package main

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"maps"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"
)

// Tests run in browsers only. A student's browser gets the compiled classes
// encrypted and tells the result. That can be cheated on, so the teacher's
// browser can run all tests again.

type test struct {
	ID    string `json:"id"`
	Class string `json:"class"`
	Name  string `json:"name"`
}

// testSet is what is published with a task.
type testSet struct {
	List []test `json:"list"`
	// Test classes that run only when the teacher checks.
	Hidden []string `json:"hidden"`
	// Class files by binary name, those of the solution not among them.
	Classes map[string][]byte `json:"classes,omitempty"`
}

func (t *testSet) check() error {
	if len(t.List) > 1000 || len(t.Hidden) > 1000 || len(t.Classes) > 5000 {
		return errInvalid
	}
	for _, test := range t.List {
		if test.ID == "" || len(test.ID) > 1000 || test.Class == "" || len(test.Name) > 1000 {
			return errInvalid
		}
	}
	if t.List == nil {
		t.List = []test{}
	}
	if t.Hidden == nil {
		t.Hidden = []string{}
	}
	return nil
}

func (t *testSet) isHidden(class string) bool {
	return slices.ContainsFunc(t.Hidden, func(hidden string) bool { return class == hidden || strings.HasPrefix(class, hidden+"$") })
}

func (t *testSet) visible() []test {
	result := []test{}
	for _, test := range t.List {
		if !t.isHidden(test.Class) {
			result = append(result, test)
		}
	}
	return result
}

func (t *testSet) visibleClasses() map[string][]byte {
	classes := maps.Clone(t.Classes)
	maps.DeleteFunc(classes, func(name string, _ []byte) bool { return t.isHidden(name) })
	return classes
}

type testResult struct {
	ID     string `json:"id"`
	Status string `json:"status"` // passed, failed, skipped
	// What the assertion says, or the exception.
	Message string `json:"message,omitempty"`
	// Whether that is from an assertion: then the teacher has written it.
	Assertion bool `json:"assertion,omitempty"`
	// Whether something is missing that the test needs.
	Missing bool `json:"missing,omitempty"`
}

type result struct {
	Time    int64        `json:"time"`
	Hash    string       `json:"hash"`
	Results []testResult `json:"results"`
}

// passedOf counts the visible tests that passed.
func passedOf(results []testResult, set testSet) int {
	count := 0
	for _, test := range set.visible() {
		if slices.ContainsFunc(results, func(r testResult) bool { return r.ID == test.ID && r.Status == "passed" }) {
			count++
		}
	}
	return count
}

// cleanResults has each of these tests once. What the browser does not tell
// has failed.
func cleanResults(results []testResult, tests []test) []testResult {
	told := map[string]testResult{}
	for _, r := range results {
		if r.Status != "passed" && r.Status != "skipped" {
			r.Status = "failed"
		}
		if len(r.Message) > 2000 {
			r.Message = strings.ToValidUTF8(r.Message[:2000], "")
		}
		told[r.ID] = r
	}
	clean := []testResult{}
	for _, test := range tests {
		r, is := told[test.ID]
		if !is {
			r = testResult{ID: test.ID, Status: "failed"}
		}
		clean = append(clean, r)
	}
	return clean
}

func (s *Server) lastResult(project string, kinds ...string) (*result, error) {
	if len(kinds) == 1 {
		kinds = append(kinds, kinds[0])
	}
	var r result
	var results string
	err := s.db.QueryRow(`SELECT time, hash, results FROM results WHERE project_id = ? AND kind IN (?, ?) ORDER BY time DESC LIMIT 1`, project, kinds[0], kinds[1]).Scan(&r.Time, &r.Hash, &results)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	} else if err != nil {
		return nil, err
	}
	return &r, json.Unmarshal([]byte(results), &r.Results)
}

func (s *Server) storeResult(project, kind string, version int64, hash string, results []testResult) error {
	_, err := s.db.Exec(`INSERT INTO results (project_id, kind, version_id, hash, results, time) VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT DO UPDATE SET version_id = excluded.version_id, hash = excluded.hash, results = excluded.results, time = excluded.time`, project, kind, version, hash, asJSON(results), now())
	return err
}

// hashSources tells whether two have tested the same. The web app computes
// it too, in web/src/lib/account/tests.ts.
func hashSources(files map[string]string) string {
	hashes := []string{}
	for path, text := range files {
		if strings.HasSuffix(path, ".java") {
			sum := sha256.Sum256([]byte(path + "\x00" + text))
			hashes = append(hashes, hex.EncodeToString(sum[:]))
		}
	}
	slices.Sort(hashes)
	sum := sha256.Sum256([]byte(strings.Join(hashes, "")))
	return hex.EncodeToString(sum[:])
}

// testRun is between the moment a student's browser gets the tests and the
// moment it tells the result.
type testRun struct {
	project, hash string
	version       int64
	key           []byte
	started       time.Time
}

type testRuns struct {
	mu   sync.Mutex
	runs map[string]testRun
}

func (t *testRuns) add(id string, run testRun) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.runs == nil {
		t.runs = map[string]testRun{}
	}
	maps.DeleteFunc(t.runs, func(_ string, r testRun) bool {
		return r.project == run.project || time.Since(r.started) > 15*time.Minute
	})
	t.runs[id] = run
}

func (t *testRuns) take(id string) (testRun, bool) {
	t.mu.Lock()
	defer t.mu.Unlock()
	run, known := t.runs[id]
	delete(t.runs, id)
	return run, known
}

func (s *Server) copyVersion(project string) (*taskVersion, error) {
	return s.loadVersion(`id = (SELECT version_id FROM copies WHERE project_id = ?)`, project)
}

func (s *Server) testRoutes() {
	ownCopy := func(c *call) error {
		is, err := has(s.db, `SELECT 1 FROM copies WHERE project_id = ? AND user_id = ?`, c.PathValue("id"), c.user.ID)
		if err != nil || is {
			return err
		}
		// Also those who write a software project together.
		level, err := s.accessTo(c.PathValue("id"), c.user)
		if err == nil && (level < mayWrite || c.user.Role != "student") {
			err = errNotFound
		}
		return err
	}

	s.handle("POST /api/projects/{id}/tests", loggedIn, func(c *call) (any, error) {
		if err := ownCopy(c); err != nil {
			return nil, err
		}
		id := c.PathValue("id")
		var in struct{ Hash string }
		if err := c.read(&in); err != nil {
			return nil, err
		}
		content, err := s.rooms.content(id)
		if err != nil {
			return nil, err
		}
		if hashSources(content.texts) != in.Hash {
			return nil, refuse(http.StatusConflict, "changed")
		}
		version, err := s.copyVersion(id)
		if err != nil {
			return nil, err
		}
		plain, err := json.Marshal(version.tests.visibleClasses())
		if err != nil {
			return nil, err
		}
		key := make([]byte, 32)
		nonce := make([]byte, 12)
		_, _ = rand.Read(key)
		_, _ = rand.Read(nonce)
		block, err := aes.NewCipher(key)
		if err != nil {
			return nil, err
		}
		gcm, err := cipher.NewGCM(block)
		if err != nil {
			return nil, err
		}
		run := newID()
		s.runs.add(run, testRun{id, in.Hash, version.id, key, time.Now()})
		return fields{"run": run, "key": key, "data": gcm.Seal(nonce, nonce, plain, nil), "tests": version.tests.visible()}, nil
	})

	s.handle("POST /api/projects/{id}/results", loggedIn, func(c *call) (any, error) {
		if err := ownCopy(c); err != nil {
			return nil, err
		}
		id := c.PathValue("id")
		var in struct {
			Run       string
			Results   string // JSON, as it was signed
			Signature []byte
		}
		if err := c.read(&in); err != nil {
			return nil, err
		}
		run, known := s.runs.take(in.Run)
		if !known || run.project != id {
			return nil, refuse(http.StatusConflict, "changed")
		}
		mac := hmac.New(sha256.New, run.key)
		mac.Write([]byte(in.Run + "\n" + run.hash + "\n" + in.Results))
		var results []testResult
		if !hmac.Equal(mac.Sum(nil), in.Signature) || json.Unmarshal([]byte(in.Results), &results) != nil {
			return nil, errInvalid
		}
		version, err := s.loadVersion(`id = ?`, run.version)
		if err != nil {
			return nil, err
		}
		kind := "own"
		if over, err := has(s.db, `SELECT 1 FROM copy_due WHERE project_id = ? AND due BETWEEN 1 AND ?`, id, now()); err != nil {
			return nil, err
		} else if over {
			kind = "late"
		}
		return ok, s.storeResult(id, kind, run.version, run.hash, cleanResults(results, version.tests.visible()))
	})

	// For the teacher's browser: all tests of the task, once for all copies.
	s.handle("GET /api/tasks/{id}/tests", teachers, func(c *call) (any, error) {
		id, err := s.ownTask(c)
		if err != nil {
			return nil, err
		}
		version, err := s.latestVersion(id)
		if err != nil {
			return nil, err
		}
		return version.tests, nil
	})

	mayCheck := func(c *call) error {
		if err := s.need(c, mayRead); err != nil {
			return err
		}
		is, err := has(s.db, `SELECT 1 FROM copy_teachers WHERE project_id = ? AND user_id = ?`, c.PathValue("id"), c.user.ID)
		if err == nil && !is {
			err = errDenied
		}
		return err
	}

	// What there was at the end of the working time.
	s.handle("GET /api/projects/{id}/due", teachers, func(c *call) (any, error) {
		if err := mayCheck(c); err != nil {
			return nil, err
		}
		id := c.PathValue("id")
		var commit *string
		if err := s.db.QueryRow(`SELECT due_commit FROM copies WHERE project_id = ?`, id).Scan(&commit); err != nil {
			return nil, err
		}
		if commit != nil {
			return s.filesAt(id, *commit)
		}
		content, err := s.rooms.content(id)
		if err != nil {
			return nil, err
		}
		return content.files(), nil
	})

	s.handle("PUT /api/projects/{id}/check", teachers, func(c *call) (any, error) {
		if err := mayCheck(c); err != nil {
			return nil, err
		}
		id := c.PathValue("id")
		var in struct {
			Hash    string
			Results []testResult
		}
		if err := c.read(&in); err != nil {
			return nil, err
		}
		version, err := s.loadVersion(`id = (SELECT max(v.id) FROM task_versions v JOIN copies c ON c.task_id = v.task_id WHERE c.project_id = ?)`, id)
		if err != nil {
			return nil, err
		}
		return ok, s.storeResult(id, "check", version.id, in.Hash, cleanResults(in.Results, version.tests.List))
	})
}

type copyRow struct {
	User    string  `json:"user"`
	Name    string  `json:"name"`
	Project *string `json:"project"`
	Changed int64   `json:"changed"`
	// Whether the working time is over, or has no end.
	Over bool `json:"over"`
	// Whether the teacher may open it now.
	Open  bool    `json:"open"`
	Own   *result `json:"own"`
	Check *result `json:"check"`
	// What the teacher has asked for or got, during the working time.
	Share *copyShare `json:"share"`
	// Whose copies this student works on as well, in a software project.
	With []string `json:"with"`
}

type copyShare struct {
	Asked bool   `json:"asked"`
	Until *int64 `json:"until"`
}

// courseResults is the table that teachers see.
func (s *Server) courseResults(c *call) (any, error) {
	task, err := s.ownTask(c)
	if err != nil {
		return nil, err
	}
	course := c.PathValue("course")
	if teaches, err := s.teaches(course, c.user.ID); err != nil || !teaches {
		return nil, firstOf(err, errDenied)
	}
	rows, err := list(s.db, func(row *sql.Rows, r *copyRow) error {
		return row.Scan(&r.User, &r.Name, &r.Project, &r.Changed, &r.Over)
	}, `SELECT u.id, u.name, p.id, coalesce(p.changed, 0), coalesce(d.due <= ?, 0) FROM course_members cm JOIN users u ON u.id = cm.user_id
		LEFT JOIN copies c ON c.user_id = u.id AND c.task_id = ? LEFT JOIN projects p ON p.id = c.project_id LEFT JOIN copy_due d ON d.project_id = c.project_id
		WHERE cm.course_id = ? ORDER BY u.name COLLATE NOCASE`, now(), task, course)
	if err != nil {
		return nil, err
	}
	for i := range rows {
		r := &rows[i]
		if r.With, err = strings1(s.db, `SELECT u.name FROM shares s JOIN copy_mates m USING (project_id, user_id) JOIN copies c USING (project_id) JOIN users u ON u.id = c.user_id
			WHERE s.user_id = ? AND c.task_id = ? AND s.active AND (s.until IS NULL OR s.until > ?) ORDER BY u.name COLLATE NOCASE`, r.User, task, now()); err != nil {
			return nil, err
		}
		if r.Project == nil {
			continue
		}
		level, err := s.accessTo(*r.Project, c.user)
		if err != nil {
			return nil, err
		}
		r.Open = level > mayNothing
		if !r.Over {
			var share copyShare
			err := s.db.QueryRow(`SELECT NOT active, until FROM shares WHERE project_id = ? AND user_id = ? AND (NOT active OR until IS NULL OR until > ?)`, *r.Project, c.user.ID, now()).Scan(&share.Asked, &share.Until)
			if err == nil {
				r.Share = &share
			} else if !errors.Is(err, sql.ErrNoRows) {
				return nil, err
			}
		}
		if r.Own, err = s.lastResult(*r.Project, "own"); err != nil {
			return nil, err
		}
		if r.Check, err = s.lastResult(*r.Project, "check"); err != nil {
			return nil, err
		}
	}
	return rows, nil
}
