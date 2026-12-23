package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/reearth/ygo/crdt"
)

// A task has a template, from which every student gets a copy, and a solution,
// which also has the tests. Teachers work on both as on any project; students
// see only what has been published.

type taskCourse struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Year         string `json:"year"`
	Due          *int64 `json:"due"`
	ShowSolution bool   `json:"showSolution"`
}

type taskEntry struct {
	ID        string       `json:"id"`
	Title     string       `json:"title"`
	Team      bool         `json:"team"`
	Published bool         `json:"published"`
	Courses   []taskCourse `json:"courses"`
}

// Test classes are for teachers only.
var testCode = regexp.MustCompile(`\b(org\.junit|junit\.framework)\b`)

func isTest(path, text string) bool {
	return strings.HasSuffix(path, ".java") && testCode.MatchString(text)
}

func cleanText(text string) (string, error) {
	if len(text) > 50_000 || !utf8.ValidString(text) {
		return "", errInvalid
	}
	return strings.TrimSpace(text), nil
}

// ownTask fails unless the user may edit the task of the request.
func (s *Server) ownTask(c *call) (string, error) {
	id := c.PathValue("id")
	may, err := has(s.db, `SELECT 1 FROM task_teachers WHERE task_id = ? AND user_id = ?`, id, c.user.ID)
	if err == nil && !may {
		err = errNotFound
	}
	return id, err
}

func (s *Server) taskCourses(task string) ([]taskCourse, error) {
	return list(s.db, func(row *sql.Rows, k *taskCourse) error {
		return row.Scan(&k.ID, &k.Name, &k.Year, &k.Due, &k.ShowSolution)
	},
		`SELECT c.id, c.name, c.year, tc.due, tc.show_solution FROM task_courses tc JOIN courses c ON c.id = tc.course_id WHERE tc.task_id = ? ORDER BY c.archived, c.year DESC, c.name COLLATE NOCASE`, task)
}

// taskVersion is a published state of a task.
type taskVersion struct {
	id    int64
	time  int64
	state []byte
	tests testSet
}

func (s *Server) loadVersion(query string, args ...any) (*taskVersion, error) {
	var v taskVersion
	var tests string
	if err := s.db.QueryRow(`SELECT id, created, state, tests FROM task_versions WHERE `+query, args...).Scan(&v.id, &v.time, &v.state, &tests); err != nil {
		return nil, err
	}
	return &v, json.Unmarshal([]byte(tests), &v.tests)
}

func (s *Server) latestVersion(task string) (*taskVersion, error) {
	return s.loadVersion(`task_id = ? ORDER BY id DESC LIMIT 1`, task)
}

func (s *Server) taskRoutes() {
	s.assignmentRoutes()

	s.handle("GET /api/tasks", teachers, func(c *call) (any, error) {
		tasks, err := list(s.db, func(row *sql.Rows, t *taskEntry) error { return row.Scan(&t.ID, &t.Title, &t.Team, &t.Published) },
			`SELECT t.id, t.title, t.team, EXISTS (SELECT 1 FROM task_versions WHERE task_id = t.id) FROM tasks t
			WHERE t.id IN (SELECT task_id FROM task_teachers WHERE user_id = ?) ORDER BY t.created DESC`, c.user.ID)
		if err != nil {
			return nil, err
		}
		for i := range tasks {
			if tasks[i].Courses, err = s.taskCourses(tasks[i].ID); err != nil {
				return nil, err
			}
		}
		return tasks, nil
	})

	s.handle("POST /api/tasks", teachers, func(c *call) (any, error) {
		var in struct {
			Title, Text        string
			Team               bool
			Template, Solution []byte
		}
		if err := json.NewDecoder(http.MaxBytesReader(c.w, c.Body, maxProjectSize*3)).Decode(&in); err != nil {
			return nil, errInvalid
		}
		title, err := cleanName(in.Title)
		if err != nil {
			return nil, err
		}
		if in.Text, err = cleanText(in.Text); err != nil {
			return nil, err
		}
		for _, state := range []*[]byte{&in.Template, &in.Solution} {
			doc, err := openState(*state)
			if err != nil || incomplete(doc) {
				return nil, errInvalid
			}
			*state = doc.EncodeStateAsUpdate()
		}
		id, template, solution := newID(), newID(), newID()
		return fields{"id": id}, s.inTx(func(tx *sql.Tx) error {
			if err := s.insertProject(tx, template, c.user.ID, "template", title, in.Template, nil); err != nil {
				return err
			}
			if err := s.insertProject(tx, solution, c.user.ID, "solution", title, in.Solution, nil); err != nil {
				return err
			}
			_, err := tx.Exec(`INSERT INTO tasks (id, owner_id, title, text, team, template_id, solution_id, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, id, c.user.ID, title, in.Text, in.Team, template, solution, now())
			return err
		})
	})

	s.handle("GET /api/tasks/{id}", teachers, func(c *call) (any, error) {
		id, err := s.ownTask(c)
		if err != nil {
			return nil, err
		}
		var title, text, template, solution string
		var changed int64
		var team bool
		if err := s.db.QueryRow(`SELECT t.title, t.text, t.team, t.template_id, t.solution_id, max(a.changed, b.changed) FROM tasks t
			JOIN projects a ON a.id = t.template_id JOIN projects b ON b.id = t.solution_id WHERE t.id = ?`, id).Scan(&title, &text, &team, &template, &solution, &changed); err != nil {
			return nil, err
		}
		courses, err := s.taskCourses(id)
		if err != nil {
			return nil, err
		}
		result := fields{"id": id, "title": title, "text": text, "team": team, "template": template, "solution": solution, "changed": changed, "courses": courses, "published": nil}
		version, err := s.latestVersion(id)
		if errors.Is(err, sql.ErrNoRows) {
			return result, nil
		} else if err != nil {
			return nil, err
		}
		result["published"] = fields{"time": version.time, "tests": version.tests.List, "hidden": version.tests.Hidden}
		return result, nil
	})

	s.handle("PATCH /api/tasks/{id}", teachers, func(c *call) (any, error) {
		id, err := s.ownTask(c)
		if err != nil {
			return nil, err
		}
		var in struct {
			Title, Text string
			Team        bool
		}
		if err := s.db.QueryRow(`SELECT title, text, team FROM tasks WHERE id = ?`, id).Scan(&in.Title, &in.Text, &in.Team); err != nil {
			return nil, err
		}
		if err := c.read(&in); err != nil {
			return nil, err
		}
		if in.Title, err = cleanName(in.Title); err != nil {
			return nil, err
		}
		if in.Text, err = cleanText(in.Text); err != nil {
			return nil, err
		}
		if _, err = s.db.Exec(`UPDATE tasks SET title = ?, text = ?, team = ? WHERE id = ?`, in.Title, in.Text, in.Team, id); err != nil {
			return nil, err
		}
		s.rooms.recheck()
		affected, err := strings1(s.db, `SELECT s.user_id FROM shares s JOIN copies c USING (project_id) WHERE c.task_id = ?1 UNION SELECT c.user_id FROM shares s JOIN copies c USING (project_id) WHERE c.task_id = ?1`, id)
		s.live.notify(affected...)
		return ok, err
	})

	// What the students have made of it stays theirs, as a project of their own.
	s.handle("DELETE /api/tasks/{id}", teachers, func(c *call) (any, error) {
		id, err := s.ownTask(c)
		if err != nil {
			return nil, err
		}
		var template, solution string
		err = s.inTx(func(tx *sql.Tx) error {
			if err := tx.QueryRow(`SELECT template_id, solution_id FROM tasks WHERE id = ?`, id).Scan(&template, &solution); err != nil {
				return err
			}
			for _, query := range []string{
				`UPDATE projects SET kind = 'private' WHERE id IN (SELECT project_id FROM copies WHERE task_id = ?)`,
				`DELETE FROM results WHERE project_id IN (SELECT project_id FROM copies WHERE task_id = ?)`,
				`DELETE FROM copies WHERE task_id = ?`,
				`DELETE FROM tasks WHERE id = ?`,
			} {
				if _, err := tx.Exec(query, id); err != nil {
					return err
				}
			}
			return nil
		})
		if err != nil {
			return nil, err
		}
		s.rooms.recheck()
		return ok, errors.Join(s.removeProject(template), s.removeProject(solution))
	})

	s.handle("PUT /api/tasks/{id}/courses/{course}", teachers, func(c *call) (any, error) {
		id, err := s.ownTask(c)
		if err != nil {
			return nil, err
		}
		if teaches, err := s.teaches(c.PathValue("course"), c.user.ID); err != nil || !teaches {
			return nil, firstOf(err, errDenied)
		}
		var in struct {
			Due          *int64
			ShowSolution bool
		}
		if err := c.read(&in); err != nil {
			return nil, err
		}
		_, err = s.db.Exec(`INSERT INTO task_courses (task_id, course_id, due, show_solution) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET due = excluded.due, show_solution = excluded.show_solution`,
			id, c.PathValue("course"), in.Due, in.ShowSolution)
		if err != nil {
			return nil, err
		}
		return ok, s.dueChanged()
	})

	s.handle("DELETE /api/tasks/{id}/courses/{course}", teachers, func(c *call) (any, error) {
		id, err := s.ownTask(c)
		if err != nil {
			return nil, err
		}
		if teaches, err := s.teaches(c.PathValue("course"), c.user.ID); err != nil || !teaches {
			return nil, firstOf(err, errDenied)
		}
		if _, err = s.db.Exec(`DELETE FROM task_courses WHERE task_id = ? AND course_id = ?`, id, c.PathValue("course")); err != nil {
			return nil, err
		}
		return ok, s.dueChanged()
	})

	// The browser of the teacher has compiled the tests and tried them on the
	// solution. From now on, students get what is there now.
	s.handle("POST /api/tasks/{id}/publish", teachers, func(c *call) (any, error) {
		id, err := s.ownTask(c)
		if err != nil {
			return nil, err
		}
		var tests testSet
		if err := json.NewDecoder(http.MaxBytesReader(c.w, c.Body, 30<<20)).Decode(&tests); err != nil {
			return nil, errInvalid
		}
		if err := tests.check(); err != nil {
			return nil, err
		}
		var title, template, solution string
		if err := s.db.QueryRow(`SELECT title, template_id, solution_id FROM tasks WHERE id = ?`, id).Scan(&title, &template, &solution); err != nil {
			return nil, err
		}
		start, err := s.rooms.content(template)
		if err != nil {
			return nil, err
		}
		for path, text := range start.texts {
			if isTest(path, text) {
				return nil, refuse(http.StatusConflict, "tests-in-template")
			}
		}
		start.name = title
		end, err := s.rooms.content(solution)
		if err != nil {
			return nil, err
		}
		shown := map[string]string{}
		for path, text := range end.texts {
			if !isTest(path, text) {
				shown[path] = text
			}
		}
		_, err = s.db.Exec(`INSERT INTO task_versions (task_id, created, state, solution, tests) VALUES (?, ?, ?, ?, ?)`, id, now(), newState(start), asJSON(shown), asJSON(tests))
		return ok, err
	})

	s.handle("GET /api/tasks/{id}/courses/{course}", teachers, s.courseResults)
}

func asJSON(value any) string {
	data, err := json.Marshal(value)
	if err != nil {
		panic(err) // only types that can be written
	}
	return string(data)
}

// firstOf returns the first error there is.
func firstOf(errs ...error) error {
	for _, err := range errs {
		if err != nil {
			return err
		}
	}
	return nil
}

// ---- the end of the working time ----

// dueChanged is called when a due time or a course of a task has changed.
func (s *Server) dueChanged() error {
	err := s.inTx(func(tx *sql.Tx) error {
		// Time was added: what came late is no longer late.
		for _, query := range []string{
			`DELETE FROM results WHERE kind = 'own' AND project_id IN (SELECT project_id FROM copy_due WHERE due > ?1) AND EXISTS (SELECT 1 FROM results r WHERE r.project_id = results.project_id AND r.kind = 'late')`,
			`UPDATE results SET kind = 'own' WHERE kind = 'late' AND project_id IN (SELECT project_id FROM copy_due WHERE due > ?1)`,
			`DELETE FROM results WHERE kind = 'check' AND project_id IN (SELECT project_id FROM copy_due WHERE due > ?1)`,
			`UPDATE copies SET due_commit = NULL WHERE due_commit IS NOT NULL AND project_id IN (SELECT project_id FROM copy_due WHERE due > ?1)`,
		} {
			if _, err := tx.Exec(query, now()); err != nil {
				return err
			}
		}
		return nil
	})
	s.rooms.recheck()
	return err
}

// endWorkingTimes keeps the state that each copy had when its time was over,
// and closes and opens doors that depend on the time.
func (s *Server) endWorkingTimes() {
	s.endShares()
	projects, err := strings1(s.db, `SELECT c.project_id FROM copies c JOIN copy_due d USING (project_id) JOIN projects p ON p.id = c.project_id
		WHERE c.due_commit IS NULL AND d.due <= ? AND p.created < d.due LIMIT 500`, now())
	if err != nil {
		log.Printf("ending working times: %v", err)
	}
	for _, project := range projects {
		if err := s.commit(project, "due", ""); err != nil {
			log.Printf("ending the working time of %s: %v", project, err)
			continue
		}
		_, head, err := s.head(project)
		if err == nil && head != nil {
			_, err = s.db.Exec(`UPDATE copies SET due_commit = ? WHERE project_id = ?`, head.Hash.String(), project)
		}
		if err != nil {
			log.Printf("ending the working time of %s: %v", project, err)
		}
	}
	s.rooms.recheck()
}

// ---- what students see ----

type assignment struct {
	Task    string  `json:"task"`
	Title   string  `json:"title"`
	Text    string  `json:"text"`
	Course  string  `json:"course"`
	Due     *int64  `json:"due"`
	Project *string `json:"project"`
	Tests   int     `json:"tests"`
	Passed  *int    `json:"passed"`
	// Copies of others that the student works on, in a software project.
	Shared []sharedCopy `json:"shared"`
}

type sharedCopy struct {
	Project string `json:"project"`
	Owner   string `json:"owner"`
}

// The task of a copy, for the workspace.
type copyInfo struct {
	Task     string `json:"task"`
	Title    string `json:"title"`
	Text     string `json:"text"`
	Team     bool   `json:"team"`
	Course   string `json:"course"`
	Due      *int64 `json:"due"`
	Over     bool   `json:"over"`
	Solution bool   `json:"solution"`
	Tests    []test `json:"tests"`
	// How many tests run only when the teacher checks.
	Hidden    int      `json:"hidden"`
	Result    *result  `json:"result"`
	Conflicts []string `json:"conflicts"`
}

const never = 9_000_000_000_000_000

func (s *Server) assignmentRoutes() {
	s.handle("GET /api/assignments", loggedIn, func(c *call) (any, error) {
		all, err := list(s.db, func(row *sql.Rows, a *assignment) error {
			var tests string
			var results *string
			if err := row.Scan(&a.Task, &a.Title, &a.Text, &a.Course, &a.Due, &a.Project, &tests, &results); err != nil {
				return err
			}
			if *a.Due >= never {
				a.Due = nil
			}
			var set testSet
			if err := json.Unmarshal([]byte(tests), &set); err != nil {
				return err
			}
			a.Tests = len(set.visible())
			if results != nil {
				var list []testResult
				if err := json.Unmarshal([]byte(*results), &list); err != nil {
					return err
				}
				passed := passedOf(list, set)
				a.Passed = &passed
			}
			return nil
		}, `SELECT t.id, t.title, t.text, group_concat(c.name, ', '), max(coalesce(tc.due, 9000000000000000)) AS due, cp.project_id,
				(SELECT json_remove(tests, '$.classes') FROM task_versions WHERE task_id = t.id ORDER BY id DESC LIMIT 1),
				(SELECT results FROM results WHERE project_id = cp.project_id AND kind IN ('own', 'late') ORDER BY time DESC LIMIT 1)
			FROM course_members cm JOIN courses c ON c.id = cm.course_id AND c.archived = 0
			JOIN task_courses tc ON tc.course_id = c.id JOIN tasks t ON t.id = tc.task_id
			LEFT JOIN copies cp ON cp.task_id = t.id AND cp.user_id = cm.user_id
			WHERE cm.user_id = ? AND EXISTS (SELECT 1 FROM task_versions WHERE task_id = t.id)
			GROUP BY t.id ORDER BY due, t.created`, c.user.ID)
		if err != nil {
			return nil, err
		}
		for i := range all {
			if all[i].Shared, err = list(s.db, func(row *sql.Rows, k *sharedCopy) error { return row.Scan(&k.Project, &k.Owner) },
				`SELECT c.project_id, u.name FROM shares s JOIN copy_mates m USING (project_id, user_id) JOIN copies c USING (project_id) JOIN users u ON u.id = c.user_id
				WHERE s.user_id = ? AND c.task_id = ? AND s.active AND (s.until IS NULL OR s.until > ?) ORDER BY u.name COLLATE NOCASE`, c.user.ID, all[i].Task, now()); err != nil {
				return nil, err
			}
		}
		return all, nil
	})

	// Opens the copy of the student, makes it or brings it up to date. With
	// ?project=, the copy of somebody who has invited them.
	s.handle("POST /api/tasks/{id}/open", loggedIn, func(c *call) (any, error) {
		task := c.PathValue("id")
		if in, err := has(s.db, `SELECT 1 FROM task_courses tc JOIN course_members cm ON cm.course_id = tc.course_id WHERE tc.task_id = ? AND cm.user_id = ?`, task, c.user.ID); err != nil {
			return nil, err
		} else if !in {
			return nil, errNotFound
		}
		if shared := c.URL.Query().Get("project"); shared != "" {
			level, err := s.accessTo(shared, c.user)
			if err != nil {
				return nil, err
			}
			copied, err := has(s.db, `SELECT 1 FROM copies WHERE project_id = ? AND task_id = ?`, shared, task)
			if err != nil || !copied || level < mayWrite {
				return nil, firstOf(err, errNotFound)
			}
			return fields{"project": shared}, s.updateCopy(shared)
		}
		latest, err := s.latestVersion(task)
		if err != nil {
			return nil, err
		}
		id := newID()
		err = s.inTx(func(tx *sql.Tx) error {
			err := tx.QueryRow(`SELECT project_id FROM copies WHERE task_id = ? AND user_id = ?`, task, c.user.ID).Scan(&id)
			if !errors.Is(err, sql.ErrNoRows) {
				return err
			}
			var title, summary string
			if err := tx.QueryRow(`SELECT t.title, p.summary FROM tasks t JOIN projects p ON p.id = t.template_id WHERE t.id = ?`, task).Scan(&title, &summary); err != nil {
				return err
			}
			if err := s.insertProject(tx, id, c.user.ID, "copy", title, latest.state, json.RawMessage(summary)); err != nil {
				return err
			}
			_, err = tx.Exec(`INSERT INTO copies (project_id, task_id, user_id, version_id) VALUES (?, ?, ?, ?)`, id, task, c.user.ID, latest.id)
			return err
		})
		if err != nil {
			return nil, err
		}
		return fields{"project": id}, s.updateCopy(id)
	})

	s.handle("GET /api/projects/{id}/task", loggedIn, func(c *call) (any, error) {
		if err := s.need(c, mayRead); err != nil {
			return nil, err
		}
		id := c.PathValue("id")
		var info copyInfo
		var version int64
		var conflicts string
		var show bool
		if err := s.db.QueryRow(`SELECT t.id, t.title, t.text, t.team, c.version_id, c.conflicts,
				coalesce((SELECT group_concat(k.name, ', ') FROM task_courses tc JOIN courses k ON k.id = tc.course_id JOIN course_members cm ON cm.course_id = k.id WHERE tc.task_id = t.id AND cm.user_id = c.user_id), ''),
				(SELECT due FROM copy_due WHERE project_id = c.project_id),
				EXISTS (SELECT 1 FROM task_courses tc JOIN course_members cm ON cm.course_id = tc.course_id WHERE tc.task_id = t.id AND cm.user_id = c.user_id AND tc.show_solution = 1)
			FROM copies c JOIN tasks t ON t.id = c.task_id WHERE c.project_id = ?`, id).Scan(&info.Task, &info.Title, &info.Text, &info.Team, &version, &conflicts, &info.Course, &info.Due, &show); err != nil {
			return nil, err
		}
		info.Over = info.Due != nil && *info.Due <= now()
		info.Solution = show && info.Over
		if info.Due != nil && *info.Due >= never {
			info.Due = nil
		}
		if err := json.Unmarshal([]byte(conflicts), &info.Conflicts); err != nil {
			return nil, err
		}
		v, err := s.loadVersion(`id = ?`, version)
		if err != nil {
			return nil, err
		}
		info.Tests = v.tests.visible()
		info.Hidden = len(v.tests.List) - len(info.Tests)
		info.Result, err = s.lastResult(id, "own", "late")
		return info, err
	})

	// The texts of the template that this copy is based on.
	s.handle("GET /api/projects/{id}/template", loggedIn, func(c *call) (any, error) {
		if err := s.need(c, mayRead); err != nil {
			return nil, err
		}
		v, err := s.loadVersion(`id = (SELECT version_id FROM copies WHERE project_id = ?)`, c.PathValue("id"))
		if err != nil {
			return nil, err
		}
		content, err := contentOf(v.state)
		if err != nil {
			return nil, err
		}
		return content.texts, nil
	})

	// The student has seen that the teacher has changed the same file.
	s.handle("DELETE /api/projects/{id}/conflicts", loggedIn, func(c *call) (any, error) {
		if err := s.need(c, mayWrite); err != nil {
			return nil, err
		}
		var in struct{ Path string }
		if err := c.read(&in); err != nil {
			return nil, err
		}
		return ok, s.inTx(func(tx *sql.Tx) error {
			var text string
			if err := tx.QueryRow(`SELECT conflicts FROM copies WHERE project_id = ?`, c.PathValue("id")).Scan(&text); err != nil {
				return err
			}
			var paths []string
			if err := json.Unmarshal([]byte(text), &paths); err != nil {
				return err
			}
			paths = slices.DeleteFunc(paths, func(path string) bool { return path == in.Path })
			_, err := tx.Exec(`UPDATE copies SET conflicts = ? WHERE project_id = ?`, asJSON(paths), c.PathValue("id"))
			return err
		})
	})

	s.handle("GET /api/projects/{id}/solution", loggedIn, func(c *call) (any, error) {
		if err := s.need(c, mayRead); err != nil {
			return nil, err
		}
		id := c.PathValue("id")
		var solution string
		if err := s.db.QueryRow(`SELECT v.solution FROM copies c JOIN task_versions v ON v.task_id = c.task_id WHERE c.project_id = ? ORDER BY v.id DESC LIMIT 1`, id).Scan(&solution); err != nil {
			return nil, err
		}
		if !teachers(c.user) {
			if may, err := has(s.db, `SELECT 1 FROM copies c JOIN task_courses tc ON tc.task_id = c.task_id JOIN course_members cm ON cm.course_id = tc.course_id AND cm.user_id = c.user_id
				JOIN copy_due d ON d.project_id = c.project_id WHERE c.project_id = ? AND tc.show_solution = 1 AND d.due <= ?`, id, now()); err != nil || !may {
				return nil, firstOf(err, errDenied)
			}
		}
		return json.RawMessage(solution), nil
	})
}

// updateCopy brings what the teacher has changed since into a copy. Files that
// the student has changed as well stay as they are, and are noted.
func (s *Server) updateCopy(project string) error {
	var task, noted string
	var had int64
	if err := s.db.QueryRow(`SELECT task_id, version_id, conflicts FROM copies WHERE project_id = ?`, project).Scan(&task, &had, &noted); err != nil {
		return err
	}
	latest, err := s.latestVersion(task)
	if err != nil || latest.id == had {
		return err
	}
	base, err := s.loadVersion(`id = ?`, had)
	if err != nil {
		return err
	}
	old, err := contentOf(base.state)
	if err != nil {
		return err
	}
	new, err := contentOf(latest.state)
	if err != nil {
		return err
	}
	var conflicts []string
	if err := json.Unmarshal([]byte(noted), &conflicts); err != nil {
		return err
	}
	// The present state stays in the history.
	if err := s.commit(project, "auto", ""); err != nil {
		return err
	}
	err = s.rooms.change(project, func(doc *crdt.Doc, transact func(func(*crdt.Transaction))) {
		mine := readContent(doc)
		files, diagram := doc.GetMap("files"), doc.GetMap("diagram")
		transact(func(txn *crdt.Transaction) {
			paths := slices.Sorted(old.paths())
			for path := range new.paths() {
				if old.file(path) == "" {
					paths = append(paths, path)
				}
			}
			for _, path := range paths {
				before, now, own := old.file(path), new.file(path), mine.file(path)
				if now == own {
					conflicts = slices.DeleteFunc(conflicts, func(p string) bool { return p == path })
					continue
				}
				if now == before {
					continue // not changed by the teacher
				}
				if own != before {
					if !slices.Contains(conflicts, path) {
						conflicts = append(conflicts, path)
					}
					continue
				}
				switch text, isText := new.texts[path]; {
				case isText:
					files.Set(txn, path, newText(txn, text))
				case now != "":
					files.Set(txn, path, new.binaries[path])
				default:
					files.Delete(txn, path)
					diagram.Delete(txn, path)
				}
				if at, placed := new.positions[path]; placed && own == "" {
					diagram.Set(txn, path, at.value())
				}
			}
		})
	})
	if err != nil {
		return err
	}
	_, err = s.db.Exec(`UPDATE copies SET version_id = ?, conflicts = ? WHERE project_id = ?`, latest.id, asJSON(append([]string{}, conflicts...)), project)
	return err
}
