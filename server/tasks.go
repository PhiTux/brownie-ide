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

// Every project of a teacher is a task in waiting: it has a text and may have
// a solution, which is a project of its own. Once it is given to a course,
// every student gets a copy. The tests are in the solution, or in the project
// if there is none. Students see only what has been published.

type taskCourse struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Year         string `json:"year"`
	Due          *int64 `json:"due"`
	ShowSolution bool   `json:"showSolution"`
	// In the folders of the course.
	Folder *string `json:"folder"`
	// Whether the course sees it.
	Published bool `json:"published"`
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
	may, err := has(s.db, `SELECT 1 FROM task_teachers tt JOIN tasks t ON t.id = tt.task_id JOIN projects p ON p.id = t.template_id AND p.kind = 'private' WHERE t.id = ? AND tt.user_id = ?`, id, c.user.ID)
	if err == nil && !may {
		err = errNotFound
	}
	return id, err
}

func (s *Server) taskCourses(task string) ([]taskCourse, error) {
	return list(s.db, func(row *sql.Rows, k *taskCourse) error {
		return row.Scan(&k.ID, &k.Name, &k.Year, &k.Due, &k.ShowSolution, &k.Folder, &k.Published)
	},
		`SELECT c.id, c.name, c.year, tc.due, tc.show_solution, tc.folder_id, tc.published AND EXISTS (SELECT 1 FROM task_versions WHERE task_id = tc.task_id) FROM task_courses tc JOIN courses c ON c.id = tc.course_id WHERE tc.task_id = ? ORDER BY c.archived, c.year DESC, c.name COLLATE NOCASE`, task)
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

	s.handle("GET /api/tasks/{id}", teachers, func(c *call) (any, error) {
		id, err := s.ownTask(c)
		if err != nil {
			return nil, err
		}
		var title, text, project string
		var solution *string
		var changed int64
		var team bool
		if err := s.db.QueryRow(`SELECT a.name, t.text, t.team, t.template_id, t.solution_id, max(a.changed, coalesce(b.changed, 0)) FROM tasks t
			JOIN projects a ON a.id = t.template_id LEFT JOIN projects b ON b.id = t.solution_id WHERE t.id = ?`, id).Scan(&title, &text, &team, &project, &solution, &changed); err != nil {
			return nil, err
		}
		courses, err := s.taskCourses(id)
		if err != nil {
			return nil, err
		}
		result := fields{"id": id, "title": title, "text": text, "team": team, "project": project, "solution": solution, "changed": changed, "courses": courses, "published": nil}
		version, err := s.latestVersion(id)
		if errors.Is(err, sql.ErrNoRows) {
			return result, nil
		} else if err != nil {
			return nil, err
		}
		withSolution, err := has(s.db, `SELECT 1 FROM task_versions WHERE id = ? AND solution <> '{}'`, version.id)
		result["published"] = fields{"time": version.time, "tests": version.tests.List, "hidden": version.tests.Hidden, "solution": withSolution}
		return result, err
	})

	s.handle("PATCH /api/tasks/{id}", teachers, func(c *call) (any, error) {
		id, err := s.ownTask(c)
		if err != nil {
			return nil, err
		}
		var in struct {
			Text string
			Team bool
		}
		if err := s.db.QueryRow(`SELECT text, team FROM tasks WHERE id = ?`, id).Scan(&in.Text, &in.Team); err != nil {
			return nil, err
		}
		if err := c.read(&in); err != nil {
			return nil, err
		}
		if in.Text, err = cleanText(in.Text); err != nil {
			return nil, err
		}
		if _, err = s.db.Exec(`UPDATE tasks SET text = ?, team = ? WHERE id = ?`, in.Text, in.Team, id); err != nil {
			return nil, err
		}
		s.rooms.recheck()
		affected, err := strings1(s.db, `SELECT s.user_id FROM shares s JOIN copies c USING (project_id) WHERE c.task_id = ?1 UNION SELECT c.user_id FROM shares s JOIN copies c USING (project_id) WHERE c.task_id = ?1`, id)
		s.live.notify(affected...)
		return ok, err
	})

	// The solution begins as a copy of the project, or another project of the
	// same teacher becomes it.
	s.handle("POST /api/tasks/{id}/solution", teachers, func(c *call) (any, error) {
		id, err := s.ownTask(c)
		if err != nil {
			return nil, err
		}
		var in struct{ Name, Project string }
		if err := c.read(&in); err != nil {
			return nil, err
		}
		var owner, project string
		var summary string
		if err := s.db.QueryRow(`SELECT t.owner_id, t.template_id, p.summary FROM tasks t JOIN projects p ON p.id = t.template_id WHERE t.id = ?`, id).Scan(&owner, &project, &summary); err != nil {
			return nil, err
		}
		solution := in.Project
		var state []byte
		if solution == "" {
			if in.Name, err = cleanName(in.Name); err != nil {
				return nil, err
			}
			start, err := s.rooms.content(project)
			if err != nil {
				return nil, err
			}
			start.name = in.Name
			solution, state = newID(), newState(start)
		}
		err = s.inTx(func(tx *sql.Tx) error {
			if exists, err := has(tx, `SELECT 1 FROM tasks WHERE id = ? AND solution_id IS NOT NULL`, id); err != nil || exists {
				return firstOf(err, refuse(http.StatusConflict, "has-solution"))
			}
			if state != nil {
				if err := s.insertProject(tx, solution, owner, "solution", in.Name, state, json.RawMessage(summary)); err != nil {
					return err
				}
			} else {
				if owner != c.user.ID || solution == project {
					return errDenied
				}
				if own, err := has(tx, `SELECT 1 FROM projects WHERE id = ? AND owner_id = ? AND kind = 'private'`, solution, owner); err != nil || !own {
					return firstOf(err, errNotFound)
				}
				// Not if it is a task itself, or has been one.
				if used, err := has(tx, `SELECT 1 FROM tasks t WHERE t.template_id = ? AND (t.solution_id IS NOT NULL OR `+inUse+`)`, solution); err != nil || used {
					return firstOf(err, refuse(http.StatusConflict, "is-task"))
				}
				if _, err := tx.Exec(`UPDATE projects SET kind = 'solution' WHERE id = ?`, solution); err != nil {
					return err
				}
				if _, err := tx.Exec(`DELETE FROM shares WHERE project_id = ?`, solution); err != nil {
					return err
				}
			}
			_, err := tx.Exec(`UPDATE tasks SET solution_id = ? WHERE id = ?`, solution, id)
			return err
		})
		if err != nil {
			return nil, err
		}
		s.rooms.recheck()
		return fields{"project": solution}, nil
	})

	// The solution as the course sees it, also without a copy.
	s.handle("GET /api/tasks/{id}/solution", loggedIn, func(c *call) (any, error) {
		id := c.PathValue("id")
		if may, err := has(s.db, `SELECT 1 FROM task_courses tc JOIN course_members cm ON cm.course_id = tc.course_id JOIN courses k ON k.id = tc.course_id AND NOT k.archived
			WHERE tc.task_id = ? AND cm.user_id = ? AND tc.published AND tc.show_solution`, id, c.user.ID); err != nil || !may {
			return nil, firstOf(err, errNotFound)
		}
		var solution string
		err := s.db.QueryRow(`SELECT solution FROM task_versions WHERE task_id = ? ORDER BY id DESC LIMIT 1`, id).Scan(&solution)
		return json.RawMessage(solution), err
	})

	// The solution becomes a project of its own again.
	s.handle("DELETE /api/tasks/{id}/solution", teachers, func(c *call) (any, error) {
		id, err := s.ownTask(c)
		if err != nil {
			return nil, err
		}
		err = s.inTx(func(tx *sql.Tx) error {
			var owner, solution string
			if err := tx.QueryRow(`SELECT owner_id, solution_id FROM tasks WHERE id = ? AND solution_id IS NOT NULL`, id).Scan(&owner, &solution); err != nil {
				return err
			}
			if owner != c.user.ID {
				return errDenied // it would be gone for the others
			}
			for _, query := range []string{
				`UPDATE tasks SET solution_id = NULL WHERE id = ?1`,
				`UPDATE projects SET kind = 'private' WHERE id = ?2`,
				missingTasks + ` AND p.id = ?2`,
				// Next to the project, unless it has had a place before.
				`INSERT OR IGNORE INTO placements (user_id, project_id, folder_id) SELECT l.user_id, ?2, l.folder_id FROM placements l JOIN tasks t ON t.template_id = l.project_id AND t.owner_id = l.user_id WHERE t.id = ?1`,
			} {
				if _, err := tx.Exec(query, id, solution); err != nil {
					return err
				}
			}
			return nil
		})
		s.rooms.recheck()
		return ok, err
	})

	// Gives a task to a course, or changes what is told in the request. The
	// course sees it once published is set.
	s.handle("PUT /api/tasks/{id}/courses/{course}", teachers, func(c *call) (any, error) {
		id, err := s.ownTask(c)
		if err != nil {
			return nil, err
		}
		course := c.PathValue("course")
		if teaches, err := s.teaches(course, c.user.ID); err != nil || !teaches {
			return nil, firstOf(err, errDenied)
		}
		var in struct {
			Due          *int64
			ShowSolution bool
			Folder       *string
			Published    bool
		}
		if err := s.db.QueryRow(`SELECT due, show_solution, folder_id, published FROM task_courses WHERE task_id = ? AND course_id = ?`, id, course).Scan(&in.Due, &in.ShowSolution, &in.Folder, &in.Published); err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
		if err := c.read(&in); err != nil {
			return nil, err
		}
		if in.Folder != nil {
			if known, err := has(s.db, `SELECT 1 FROM course_folders WHERE id = ? AND course_id = ?`, *in.Folder, course); err != nil || !known {
				return nil, firstOf(err, errNotFound)
			}
		}
		_, err = s.db.Exec(`INSERT INTO task_courses (task_id, course_id, due, show_solution, folder_id, published) VALUES (?, ?, ?, ?, ?, ?)
			ON CONFLICT DO UPDATE SET due = excluded.due, show_solution = excluded.show_solution, folder_id = excluded.folder_id, published = excluded.published`, id, course, in.Due, in.ShowSolution, in.Folder, in.Published)
		if err != nil {
			return nil, err
		}
		return ok, errors.Join(s.dueChanged(), s.courseChanged(course))
	})

	s.handle("DELETE /api/tasks/{id}/courses/{course}", teachers, func(c *call) (any, error) {
		id, err := s.ownTask(c)
		if err != nil {
			return nil, err
		}
		course := c.PathValue("course")
		if teaches, err := s.teaches(course, c.user.ID); err != nil || !teaches {
			return nil, firstOf(err, errDenied)
		}
		if _, err = s.db.Exec(`DELETE FROM task_courses WHERE task_id = ? AND course_id = ?`, id, course); err != nil {
			return nil, err
		}
		return ok, errors.Join(s.dueChanged(), s.courseChanged(course))
	})

	// The browser of the teacher has compiled the tests and tried them on the
	// solution. From now on, students get what is there now, in the courses
	// where the task is published.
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
		var project, title string
		var solution *string
		if err := s.db.QueryRow(`SELECT t.template_id, t.solution_id, p.name FROM tasks t JOIN projects p ON p.id = t.template_id WHERE t.id = ?`, id).Scan(&project, &solution, &title); err != nil {
			return nil, err
		}
		start, err := s.rooms.content(project)
		if err != nil {
			return nil, err
		}
		start.name = title
		for path, text := range start.texts {
			if isTest(path, text) {
				delete(start.texts, path)
				delete(start.positions, path)
			}
		}
		shown := map[string]string{}
		if solution != nil {
			end, err := s.rooms.content(*solution)
			if err != nil {
				return nil, err
			}
			for path, text := range end.texts {
				if !isTest(path, text) {
					shown[path] = text
				}
			}
		}
		if _, err = s.db.Exec(`INSERT INTO task_versions (task_id, created, state, solution, tests) VALUES (?, ?, ?, ?, ?)`, id, now(), newState(start), asJSON(shown), asJSON(tests)); err != nil {
			return nil, err
		}
		courses, err := strings1(s.db, `SELECT course_id FROM task_courses WHERE task_id = ? AND published`, id)
		for _, course := range courses {
			err = errors.Join(err, s.courseChanged(course))
		}
		return ok, err
	})

	s.handle("GET /api/tasks/{id}/courses/{course}", teachers, s.courseResults)
}

// inUse is whether a task t is one that others have to do with.
const inUse = `(EXISTS (SELECT 1 FROM task_courses WHERE task_id = t.id) OR EXISTS (SELECT 1 FROM copies WHERE task_id = t.id))`

// courseChanged tells the students that there is something new to see.
func (s *Server) courseChanged(course string) error {
	members, err := strings1(s.db, `SELECT user_id FROM course_members WHERE course_id = ?`, course)
	s.live.notify(members...)
	return err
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

// courseTask is a task of a course, for its teachers and its students.
type courseTask struct {
	Task   string  `json:"task"`
	Title  string  `json:"title"`
	Text   string  `json:"text"`
	Team   bool    `json:"team"`
	Folder *string `json:"folder"`
	Due    *int64  `json:"due"`
	// The copy of the student, or the project of the teacher.
	Project *string `json:"project"`
	// Whether students can see it.
	ShowSolution bool `json:"showSolution"`

	// For students.
	Tests  int  `json:"tests"`
	Passed *int `json:"passed"`
	// Copies of others that the student works on, in a software project.
	Shared []sharedCopy `json:"shared"`

	// For teachers.
	Solution  *string `json:"solution"`
	Published bool    `json:"published"`
	Started   int     `json:"started"`
}

type sharedCopy struct {
	Project string `json:"project"`
	Owner   string `json:"owner"`
}

// The task of a copy, for the workspace. Solution is whether it may be seen.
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

func (s *Server) studentTasks(course, user string) ([]courseTask, error) {
	// Who has the task in two courses has the longer time.
	tasks, err := list(s.db, func(row *sql.Rows, t *courseTask) error {
		var tests string
		var results *string
		if err := row.Scan(&t.Task, &t.Title, &t.Text, &t.Team, &t.Folder, &t.Due, &t.Project, &tests, &results, &t.ShowSolution); err != nil {
			return err
		}
		t.Published = true
		if *t.Due >= never {
			t.Due = nil
		}
		var set testSet
		if err := json.Unmarshal([]byte(tests), &set); err != nil {
			return err
		}
		t.Tests = len(set.visible())
		if results != nil {
			var list []testResult
			if err := json.Unmarshal([]byte(*results), &list); err != nil {
				return err
			}
			passed := passedOf(list, set)
			t.Passed = &passed
		}
		return nil
	}, `SELECT t.id, p.name, t.text, t.team, here.folder_id, max(coalesce(tc.due, 9000000000000000)), cp.project_id,
			(SELECT json_remove(tests, '$.classes') FROM task_versions WHERE task_id = t.id ORDER BY id DESC LIMIT 1),
			(SELECT results FROM results WHERE project_id = cp.project_id AND kind IN ('own', 'late') ORDER BY time DESC LIMIT 1),
			max(tc.show_solution) AND (SELECT solution FROM task_versions WHERE task_id = t.id ORDER BY id DESC LIMIT 1) <> '{}'
		FROM task_courses here JOIN tasks t ON t.id = here.task_id JOIN projects p ON p.id = t.template_id
		JOIN task_courses tc ON tc.task_id = t.id AND tc.published JOIN course_members cm ON cm.course_id = tc.course_id AND cm.user_id = ?1
		LEFT JOIN copies cp ON cp.task_id = t.id AND cp.user_id = ?1
		WHERE here.course_id = ?2 AND here.published AND EXISTS (SELECT 1 FROM task_versions WHERE task_id = t.id) GROUP BY t.id`, user, course)
	if err != nil {
		return nil, err
	}
	for i := range tasks {
		if tasks[i].Shared, err = list(s.db, func(row *sql.Rows, k *sharedCopy) error { return row.Scan(&k.Project, &k.Owner) },
			`SELECT c.project_id, u.name FROM shares s JOIN copy_mates m USING (project_id, user_id) JOIN copies c USING (project_id) JOIN users u ON u.id = c.user_id
			WHERE s.user_id = ? AND c.task_id = ? AND s.active AND (s.until IS NULL OR s.until > ?) ORDER BY u.name COLLATE NOCASE`, user, tasks[i].Task, now()); err != nil {
			return nil, err
		}
	}
	return tasks, nil
}

func (s *Server) assignmentRoutes() {
	s.handle("GET /api/courses/{id}/tasks", loggedIn, func(c *call) (any, error) {
		id := c.PathValue("id")
		teaches, err := s.teaches(id, c.user.ID)
		if err != nil {
			return nil, err
		}
		var tasks []courseTask
		if teaches {
			tasks, err = list(s.db, func(row *sql.Rows, t *courseTask) error {
				t.Shared = []sharedCopy{}
				return row.Scan(&t.Task, &t.Title, &t.Text, &t.Team, &t.Folder, &t.Due, &t.ShowSolution, &t.Project, &t.Solution, &t.Published, &t.Started)
			}, `SELECT t.id, p.name, t.text, t.team, tc.folder_id, tc.due, tc.show_solution, t.template_id, t.solution_id, tc.published AND EXISTS (SELECT 1 FROM task_versions WHERE task_id = t.id),
					(SELECT count(*) FROM copies c JOIN course_members cm ON cm.user_id = c.user_id AND cm.course_id = tc.course_id WHERE c.task_id = t.id)
				FROM task_courses tc JOIN tasks t ON t.id = tc.task_id JOIN projects p ON p.id = t.template_id WHERE tc.course_id = ?`, id)
		} else {
			if in, err := has(s.db, `SELECT 1 FROM course_members cm JOIN courses c ON c.id = cm.course_id AND NOT c.archived WHERE c.id = ? AND cm.user_id = ?`, id, c.user.ID); err != nil || !in {
				return nil, firstOf(err, errNotFound)
			}
			tasks, err = s.studentTasks(id, c.user.ID)
		}
		if err != nil {
			return nil, err
		}
		folders, err := list(s.db, func(row *sql.Rows, f *folder) error { return row.Scan(&f.ID, &f.Parent, &f.Name) }, `SELECT id, parent_id, name FROM course_folders WHERE course_id = ?`, id)
		return fields{"folders": folders, "tasks": tasks}, err
	})

	// Opens the copy of the student, makes it or brings it up to date. With
	// ?project=, the copy of somebody who has invited them.
	s.handle("POST /api/tasks/{id}/open", loggedIn, func(c *call) (any, error) {
		task := c.PathValue("id")
		if in, err := has(s.db, `SELECT 1 FROM task_courses tc JOIN course_members cm ON cm.course_id = tc.course_id WHERE tc.task_id = ? AND cm.user_id = ? AND tc.published`, task, c.user.ID); err != nil {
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
			if err := tx.QueryRow(`SELECT p.name, p.summary FROM tasks t JOIN projects p ON p.id = t.template_id WHERE t.id = ?`, task).Scan(&title, &summary); err != nil {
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
		if err := s.db.QueryRow(`SELECT t.id, p.name, t.text, t.team, c.version_id, c.conflicts,
				coalesce((SELECT group_concat(k.name, ', ') FROM task_courses tc JOIN courses k ON k.id = tc.course_id JOIN course_members cm ON cm.course_id = k.id WHERE tc.task_id = t.id AND tc.published AND cm.user_id = c.user_id), ''),
				(SELECT due FROM copy_due WHERE project_id = c.project_id),
				EXISTS (SELECT 1 FROM task_courses tc JOIN course_members cm ON cm.course_id = tc.course_id WHERE tc.task_id = t.id AND cm.user_id = c.user_id AND tc.published AND tc.show_solution OR ?2)
					AND (SELECT solution FROM task_versions WHERE task_id = t.id ORDER BY id DESC LIMIT 1) <> '{}'
			FROM copies c JOIN tasks t ON t.id = c.task_id JOIN projects p ON p.id = t.template_id WHERE c.project_id = ?1`, id, teachers(c.user)).Scan(&info.Task, &info.Title, &info.Text, &info.Team, &version, &conflicts, &info.Course, &info.Due, &info.Solution); err != nil {
			return nil, err
		}
		info.Over = info.Due != nil && *info.Due <= now()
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
			if may, err := has(s.db, `SELECT 1 FROM copies c JOIN task_courses tc ON tc.task_id = c.task_id JOIN course_members cm ON cm.course_id = tc.course_id AND cm.user_id = c.user_id WHERE c.project_id = ? AND tc.published AND tc.show_solution`, id); err != nil || !may {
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
