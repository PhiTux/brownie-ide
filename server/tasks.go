package main

import (
	"bytes"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"maps"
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
	may, err := has(s.db, `SELECT 1 FROM task_teachers tt JOIN tasks t ON t.id = tt.task_id JOIN projects p ON p.id = t.template_id AND p.kind IN ('private', 'template') WHERE t.id = ? AND tt.user_id = ?`, id, c.user.ID)
	if err == nil && !may {
		err = errNotFound
	}
	return id, err
}

// courseOf returns the course that a task belongs to, or nil.
func (s *Server) courseOf(task string) (*taskCourse, error) {
	found, err := list(s.db, func(row *sql.Rows, k *taskCourse) error {
		return row.Scan(&k.ID, &k.Name, &k.Year, &k.Due, &k.ShowSolution, &k.Folder, &k.Published)
	},
		`SELECT c.id, c.name, c.year, tc.due, tc.show_solution, tc.folder_id, tc.published AND EXISTS (SELECT 1 FROM task_versions WHERE task_id = tc.task_id) FROM task_courses tc JOIN courses c ON c.id = tc.course_id WHERE tc.task_id = ?`, task)
	if err != nil || len(found) == 0 {
		return nil, err
	}
	return &found[0], nil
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

// presentTask is what would be published now.
type presentTask struct {
	template *content
	// By path, both without test classes.
	solution map[string]string
	// A hash of the test classes.
	testSources string
}

func (s *Server) presentTask(task string) (*presentTask, error) {
	var project, title string
	var solution *string
	if err := s.db.QueryRow(`SELECT t.template_id, t.solution_id, p.name FROM tasks t JOIN projects p ON p.id = t.template_id WHERE t.id = ?`, task).Scan(&project, &solution, &title); err != nil {
		return nil, err
	}
	template, err := s.rooms.content(project)
	if err != nil {
		return nil, err
	}
	template.name = title
	tests := map[string]string{}
	for path, text := range template.texts {
		if isTest(path, text) {
			if solution == nil {
				tests[path] = text
			}
			delete(template.texts, path)
			delete(template.positions, path)
		}
	}
	shown := map[string]string{}
	if solution != nil {
		end, err := s.rooms.content(*solution)
		if err != nil {
			return nil, err
		}
		for path, text := range end.texts {
			if isTest(path, text) {
				tests[path] = text
			} else {
				shown[path] = text
			}
		}
	}
	sum := sha256.Sum256([]byte(asJSON(tests))) // sorted by path
	return &presentTask{template, shown, hex.EncodeToString(sum[:])}, nil
}

// solutionToSee has the published texts. Libraries, pictures and the places in
// the diagram are not kept with them: they are from the solution as it is now,
// or from the template.
func (s *Server) solutionToSee(task string) (*content, error) {
	var texts, title string
	var state []byte
	var project *string
	if err := s.db.QueryRow(`SELECT v.solution, v.state, p.name, t.solution_id FROM task_versions v JOIN tasks t ON t.id = v.task_id JOIN projects p ON p.id = t.template_id
		WHERE v.task_id = ? ORDER BY v.id DESC LIMIT 1`, task).Scan(&texts, &state, &title, &project); err != nil {
		return nil, err
	}
	around, err := contentOf(state)
	if err != nil {
		return nil, err
	}
	if project != nil {
		present, err := s.rooms.content(*project)
		if err != nil {
			return nil, err
		}
		maps.Copy(around.binaries, present.binaries)
		maps.Copy(around.positions, present.positions)
	}
	seen := newContent(title)
	if err := json.Unmarshal([]byte(texts), &seen.texts); err != nil {
		return nil, err
	}
	seen.language = around.language
	seen.binaries = around.binaries
	for path := range seen.texts {
		if at, placed := around.positions[path]; placed {
			seen.positions[path] = at // not of the tests, whose names nobody is to know
		}
	}
	return seen, nil
}

// changesSince returns which parts of a task differ from a published version.
func (s *Server) changesSince(task string, version *taskVersion) ([]string, error) {
	present, err := s.presentTask(task)
	if err != nil {
		return nil, err
	}
	before, err := contentOf(version.state)
	if err != nil {
		return nil, err
	}
	changes := []string{}
	if !maps.EqualFunc(before.files(), present.template.files(), bytes.Equal) {
		changes = append(changes, "template")
	}
	var solution string
	var tests *string
	if err := s.db.QueryRow(`SELECT solution, test_sources FROM task_versions WHERE id = ?`, version.id).Scan(&solution, &tests); err != nil {
		return nil, err
	}
	var shown map[string]string
	if err := json.Unmarshal([]byte(solution), &shown); err != nil {
		return nil, err
	}
	if !maps.Equal(shown, present.solution) {
		changes = append(changes, "solution")
	}
	// Older versions don't know their tests.
	if tests != nil && *tests != present.testSources {
		changes = append(changes, "tests")
	}
	return changes, nil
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
		var team, origin bool
		if err := s.db.QueryRow(`SELECT a.name, t.text, t.team, t.template_id, t.solution_id, t.origin_id IS NOT NULL FROM tasks t JOIN projects a ON a.id = t.template_id WHERE t.id = ?`, id).Scan(&title, &text, &team, &project, &solution, &origin); err != nil {
			return nil, err
		}
		course, err := s.courseOf(id)
		if err != nil {
			return nil, err
		}
		own, err := strings1(s.db, `SELECT project_id FROM copies WHERE task_id = ? AND user_id = ?`, id, c.user.ID)
		if err != nil {
			return nil, err
		}
		files, err := s.filesOf(id)
		if err != nil {
			return nil, err
		}
		result := fields{"id": id, "title": title, "text": text, "team": team, "files": files, "project": project, "solution": solution, "origin": origin, "changes": []string{}, "course": course, "published": nil, "begun": len(own) > 0}
		version, err := s.latestVersion(id)
		if errors.Is(err, sql.ErrNoRows) {
			return result, nil
		} else if err != nil {
			return nil, err
		}
		if result["changes"], err = s.changesSince(id, version); err != nil {
			return nil, err
		}
		withSolution, err := has(s.db, `SELECT 1 FROM task_versions WHERE id = ? AND solution <> '{}'`, version.id)
		result["published"] = fields{"time": version.time, "tests": version.tests.List, "hidden": version.tests.Hidden, "solution": withSolution}
		return result, err
	})

	// Somebody looks at the page of the task.
	s.handle("PUT /api/tasks/{id}/opened", teachers, func(c *call) (any, error) {
		id, err := s.ownTask(c)
		if err != nil {
			return nil, err
		}
		return ok, s.noteOpened(c.user.ID, `SELECT ?1`, id)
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
	// teacher becomes it. That one stays private: a course gets a copy of it.
	s.handle("POST /api/tasks/{id}/solution", teachers, func(c *call) (any, error) {
		id, err := s.ownTask(c)
		if err != nil {
			return nil, err
		}
		var in struct{ Name, Project string }
		if err := c.read(&in); err != nil {
			return nil, err
		}
		var owner, project, kind string
		var summary string
		if err := s.db.QueryRow(`SELECT t.owner_id, t.template_id, p.kind, p.summary FROM tasks t JOIN projects p ON p.id = t.template_id WHERE t.id = ?`, id).Scan(&owner, &project, &kind, &summary); err != nil {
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
		} else if kind == "template" {
			if err := s.db.QueryRow(`SELECT name, summary FROM projects WHERE id = ? AND owner_id = ? AND kind = 'private'`, solution, c.user.ID).Scan(&in.Name, &summary); err != nil {
				return nil, err
			}
			start, err := s.rooms.content(solution)
			if err != nil {
				return nil, err
			}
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
	// The published solution as a project that is only looked at. Nothing of what
	// a browser does with it comes back here.
	s.handle("GET /api/tasks/{id}/solution", loggedIn, func(c *call) (any, error) {
		id := c.PathValue("id")
		if may, err := has(s.db, `SELECT 1 FROM task_courses tc JOIN `+places+` cm ON cm.course_id = tc.course_id
			WHERE tc.task_id = ? AND cm.user_id = ? AND tc.published AND tc.show_solution`, id, c.user.ID); err != nil || !may {
			return nil, firstOf(err, errNotFound)
		}
		solution, err := s.solutionToSee(id)
		if err != nil {
			return nil, err
		}
		// What there is to compare it with: the user's own copy, or one they work on with others.
		copies, err := strings1(s.db, `SELECT c.project_id FROM copies c WHERE c.task_id = ?1 AND (c.user_id = ?2 OR EXISTS (SELECT 1 FROM shares s JOIN copy_mates m USING (project_id, user_id)
			WHERE s.project_id = c.project_id AND s.user_id = ?2 AND s.active AND (s.until IS NULL OR s.until > ?3))) ORDER BY c.user_id <> ?2 LIMIT 1`, id, c.user.ID, now())
		if err != nil {
			return nil, err
		}
		var course string
		if err := s.db.QueryRow(`SELECT k.name FROM task_courses tc JOIN courses k ON k.id = tc.course_id WHERE tc.task_id = ?`, id).Scan(&course); err != nil {
			return nil, err
		}
		result := fields{"title": solution.name, "course": course, "state": newState(solution), "copy": nil}
		if len(copies) > 0 {
			result["copy"] = copies[0]
		}
		return result, s.noteOpened(c.user.ID, `SELECT ?1`, id)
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

	// Gives a task to a course, which gets a copy with a project and a solution
	// of its own. The project it is made of stays as it is, and private.
	s.handle("POST /api/tasks/{id}/courses", teachers, func(c *call) (any, error) {
		id, err := s.ownTask(c)
		if err != nil {
			return nil, err
		}
		var in struct {
			Course string
			Due    *int64
			Folder *string
		}
		if err := c.read(&in); err != nil {
			return nil, err
		}
		if teaches, err := s.teaches(in.Course, c.user.ID); err != nil || !teaches {
			return nil, firstOf(err, errDenied)
		}
		if err := s.folderIn(in.Folder, in.Course); err != nil {
			return nil, err
		}
		id, _, err = s.copyTask(id, c.user.ID, "template", func(tx *sql.Tx, task, _ string) error {
			_, err := tx.Exec(`INSERT INTO task_courses (task_id, course_id, due, folder_id) VALUES (?, ?, ?, ?)`, task, in.Course, in.Due, in.Folder)
			return err
		})
		if err != nil {
			return nil, err
		}
		return fields{"task": id}, errors.Join(s.dueChanged(), s.courseChanged(in.Course))
	})

	// The other way round: a private project like the task, to keep it.
	s.handle("POST /api/tasks/{id}/private", teachers, func(c *call) (any, error) {
		id, err := s.ownTask(c)
		if err != nil {
			return nil, err
		}
		var in struct{ Folder *string }
		if err := c.read(&in); err != nil {
			return nil, err
		}
		_, project, err := s.copyTask(id, c.user.ID, "private", func(tx *sql.Tx, _, project string) error {
			// One made in the course has a private project from now on.
			if _, err := tx.Exec(`UPDATE tasks SET origin_id = ? WHERE id = ? AND origin_id IS NULL AND template_id IN (SELECT id FROM projects WHERE kind = 'template')`, project, id); err != nil {
				return err
			}
			return place(tx, c.user.ID, project, in.Folder)
		})
		return fields{"id": project}, err
	})

	// Changes what is told in the request. The course sees the task once
	// published is set.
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
		if err := s.db.QueryRow(`SELECT due, show_solution, folder_id, published FROM task_courses WHERE task_id = ? AND course_id = ?`, id, course).Scan(&in.Due, &in.ShowSolution, &in.Folder, &in.Published); err != nil {
			return nil, err
		}
		if err := c.read(&in); err != nil {
			return nil, err
		}
		if err := s.folderIn(in.Folder, course); err != nil {
			return nil, err
		}
		_, err = s.db.Exec(`UPDATE task_courses SET due = ?, show_solution = ?, folder_id = ?, published = ? WHERE task_id = ? AND course_id = ?`, in.Due, in.ShowSolution, in.Folder, in.Published, id, course)
		if err != nil {
			return nil, err
		}
		return ok, errors.Join(s.dueChanged(), s.courseChanged(course))
	})

	// The task is a copy that only this course has, so it is deleted.
	s.handle("DELETE /api/tasks/{id}/courses/{course}", teachers, func(c *call) (any, error) {
		id, err := s.ownTask(c)
		if err != nil {
			return nil, err
		}
		course := c.PathValue("course")
		if teaches, err := s.teaches(course, c.user.ID); err != nil || !teaches {
			return nil, firstOf(err, errDenied)
		}
		var project string
		if err := s.db.QueryRow(`SELECT t.template_id FROM tasks t JOIN task_courses tc ON tc.task_id = t.id WHERE t.id = ? AND tc.course_id = ?`, id, course).Scan(&project); err != nil {
			return nil, err
		}
		if err := s.removeTask(project); err != nil {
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
		present, err := s.presentTask(id)
		if err != nil {
			return nil, err
		}
		if _, err = s.db.Exec(`INSERT INTO task_versions (task_id, created, state, solution, tests, test_sources) VALUES (?, ?, ?, ?, ?, ?)`, id, now(), newState(present.template), asJSON(present.solution), asJSON(tests), present.testSources); err != nil {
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

// folderIn fails unless the folder, if there is one, is of the course.
func (s *Server) folderIn(folder *string, course string) error {
	if folder == nil {
		return nil
	}
	known, err := has(s.db, `SELECT 1 FROM course_folders WHERE id = ? AND course_id = ?`, *folder, course)
	if err == nil && !known {
		err = errNotFound
	}
	return err
}

// copyTask makes a task like another one, and returns its id and that of its
// project. As a "template" it is for a course, where it begins unpublished, as
// "private" for the user alone. then puts it where it belongs.
func (s *Server) copyTask(task, user, kind string, then func(tx *sql.Tx, task, project string) error) (string, string, error) {
	var text string
	var team bool
	var template string
	var solution, origin *string
	// Copied from another course, it still comes from the same private project.
	if err := s.db.QueryRow(`SELECT t.text, t.team, t.template_id, t.solution_id, (SELECT id FROM projects WHERE owner_id = ?2 AND kind = 'private' AND id IN (t.template_id, t.origin_id))
		FROM tasks t WHERE t.id = ?1`, task, user).Scan(&text, &team, &template, &solution, &origin); err != nil {
		return "", "", err
	}
	if kind == "private" {
		origin = nil
	}
	type part struct {
		id, kind, name, summary string
		state                   []byte
	}
	load := func(project, kind string) (*part, error) {
		p := part{id: newID(), kind: kind}
		if err := s.db.QueryRow(`SELECT name, summary FROM projects WHERE id = ?`, project).Scan(&p.name, &p.summary); err != nil {
			return nil, err
		}
		files, err := s.rooms.content(project)
		if err != nil {
			return nil, err
		}
		p.state = newState(files)
		return &p, nil
	}
	first, err := load(template, kind)
	if err != nil {
		return "", "", err
	}
	parts := []*part{first}
	var end *string
	if solution != nil {
		second, err := load(*solution, "solution")
		if err != nil {
			return "", "", err
		}
		parts, end = append(parts, second), &second.id
	}
	id := newID()
	return id, first.id, s.inTx(func(tx *sql.Tx) error {
		for _, p := range parts {
			if err := s.insertProject(tx, p.id, user, p.kind, p.name, p.state, json.RawMessage(p.summary)); err != nil {
				return err
			}
		}
		_, err := tx.Exec(`INSERT INTO tasks (id, owner_id, text, team, template_id, solution_id, origin_id, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, id, user, text, team, first.id, end, origin, now())
		if err != nil {
			return err
		}
		_, err = tx.Exec(`INSERT INTO task_files (id, task_id, name, hash, size) SELECT lower(hex(randomblob(13))), ?, name, hash, size FROM task_files WHERE task_id = ?`, id, task)
		if err != nil {
			return err
		}
		return then(tx, id, first.id)
	})
}

// inUse is whether a task t is one that others have to do with.
const inUse = `(EXISTS (SELECT 1 FROM task_courses WHERE task_id = t.id) OR EXISTS (SELECT 1 FROM copies WHERE task_id = t.id AND user_id <> t.owner_id))`

// noteOpened is for the tasks that query finds with ?1. Only those of a course
// are listed by when they were opened.
func (s *Server) noteOpened(user, query, id string) error {
	_, err := s.db.Exec(`INSERT INTO opened (user_id, task_id, time) SELECT ?2, task_id, ?3 FROM task_courses WHERE task_id IN (`+query+`)
		ON CONFLICT DO UPDATE SET time = excluded.time`, id, user, now())
	return err
}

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
		// Time was added, or there is no end any more: what came late is no longer late.
		for _, query := range []string{
			`DELETE FROM results WHERE kind = 'own' AND project_id IN (SELECT project_id FROM copy_due WHERE due > ?1 OR due = 0) AND EXISTS (SELECT 1 FROM results r WHERE r.project_id = results.project_id AND r.kind = 'late')`,
			`UPDATE results SET kind = 'own' WHERE kind = 'late' AND project_id IN (SELECT project_id FROM copy_due WHERE due > ?1 OR due = 0)`,
			`DELETE FROM results WHERE kind = 'check' AND project_id IN (SELECT project_id FROM copy_due WHERE due > ?1)`,
			`UPDATE copies SET due_commit = NULL WHERE due_commit IS NOT NULL AND project_id IN (SELECT project_id FROM copy_due WHERE due > ?1 OR due = 0)`,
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
	Task   string     `json:"task"`
	Title  string     `json:"title"`
	Text   string     `json:"text"`
	Team   bool       `json:"team"`
	Files  []taskFile `json:"files"`
	Folder *string    `json:"folder"`
	Due    *int64     `json:"due"`
	// java or python.
	Language string `json:"language"`
	// The copy of the student, or the project of the teacher.
	Project *string `json:"project"`
	// Whether students can see it.
	ShowSolution bool `json:"showSolution"`
	// When the user has last opened it, 0: never.
	Opened int64 `json:"opened"`
	// Of the project of the teacher or the copy of the student. Before there is
	// a copy, it is when the task was last published.
	Changed int64 `json:"changed"`
	Created int64 `json:"created"`

	// For students.
	Tests  int  `json:"tests"`
	Passed *int `json:"passed"`
	// Copies of others that the student works on, in a software project.
	Shared []sharedCopy `json:"shared"`

	// For teachers.
	Solution  *string `json:"solution"`
	Published bool    `json:"published"`
	Started   int     `json:"started"`
	// Whether the teacher has a copy, too, to show how it is done.
	Begun bool `json:"begun"`
	// Whether there is a private project of it. For teachers.
	Origin bool `json:"origin"`
}

// ownProject is one that a student has begun among the tasks. Only they see it.
type ownProject struct {
	Project  string  `json:"project"`
	Title    string  `json:"title"`
	Folder   *string `json:"folder"`
	Language string  `json:"language"`
	Opened   int64   `json:"opened"`
	Changed  int64   `json:"changed"`
	Created  int64   `json:"created"`
	// Whether somebody is invited, who sees it as well.
	Shared bool `json:"shared"`
}

func (s *Server) ownProjects(course, user string) ([]ownProject, error) {
	return list(s.db, func(row *sql.Rows, p *ownProject) error {
		return row.Scan(&p.Project, &p.Title, &p.Folder, &p.Language, &p.Opened, &p.Changed, &p.Created, &p.Shared)
	}, `SELECT p.id, p.name, cp.folder_id, coalesce(json_extract(p.summary, '$.language'), 'java'), cp.opened, p.changed, p.created,
			EXISTS (SELECT 1 FROM shares WHERE project_id = p.id AND active AND (until IS NULL OR until > ?3))
		FROM course_projects cp JOIN projects p ON p.id = cp.project_id WHERE cp.course_id = ?1 AND p.owner_id = ?2`, course, user, now())
}

// learnsIn is whether a student (?2) is in a course (?1) that goes on.
const learnsIn = `SELECT 1 FROM course_members cm JOIN courses c ON c.id = cm.course_id AND NOT c.archived WHERE c.id = ?1 AND cm.user_id = ?2`

type sharedCopy struct {
	Project string `json:"project"`
	Owner   string `json:"owner"`
}

// The task of a copy, for the workspace. Solution is whether it may be seen.
type copyInfo struct {
	Task     string     `json:"task"`
	Title    string     `json:"title"`
	Text     string     `json:"text"`
	Team     bool       `json:"team"`
	Files    []taskFile `json:"files"`
	Course   string     `json:"course"`
	Due      *int64     `json:"due"`
	Over     bool       `json:"over"`
	Solution bool       `json:"solution"`
	Tests    []test     `json:"tests"`
	// How many tests run only when the teacher checks.
	Hidden    int      `json:"hidden"`
	Result    *result  `json:"result"`
	Conflicts []string `json:"conflicts"`
}

const never = 9_000_000_000_000_000

// places is who learns or teaches in which course.
const places = `(SELECT course_id, user_id FROM course_members UNION SELECT course_id, user_id FROM course_teachers)`

// takesPart is whether somebody (?2) sees a task (?1) in one of their courses.
const takesPart = `SELECT 1 FROM task_courses tc JOIN ` + places + ` p ON p.course_id = tc.course_id WHERE tc.task_id = ?1 AND tc.published AND p.user_id = ?2`

func (s *Server) studentTasks(course, user string) ([]courseTask, error) {
	tasks, err := list(s.db, func(row *sql.Rows, t *courseTask) error {
		var tests string
		var results *string
		if err := row.Scan(&t.Task, &t.Title, &t.Text, &t.Team, &t.Folder, &t.Due, &t.Project, &tests, &results, &t.ShowSolution, &t.Opened, &t.Changed, &t.Created, &t.Language); err != nil {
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
	}, `SELECT t.id, p.name, t.text, t.team, tc.folder_id, coalesce(tc.due, 9000000000000000), cp.project_id,
			(SELECT json_remove(tests, '$.classes') FROM task_versions WHERE task_id = t.id ORDER BY id DESC LIMIT 1),
			(SELECT results FROM results WHERE project_id = cp.project_id AND kind IN ('own', 'late') ORDER BY time DESC LIMIT 1),
			tc.show_solution AND (SELECT solution FROM task_versions WHERE task_id = t.id ORDER BY id DESC LIMIT 1) <> '{}',
			coalesce((SELECT time FROM opened WHERE user_id = ?1 AND task_id = t.id), 0),
			coalesce((SELECT changed FROM projects WHERE id = cp.project_id), (SELECT max(created) FROM task_versions WHERE task_id = t.id)), t.created, coalesce(json_extract(p.summary, '$.language'), 'java')
		FROM task_courses tc JOIN tasks t ON t.id = tc.task_id JOIN projects p ON p.id = t.template_id
		JOIN course_members cm ON cm.course_id = tc.course_id AND cm.user_id = ?1
		LEFT JOIN copies cp ON cp.task_id = t.id AND cp.user_id = ?1
		WHERE tc.course_id = ?2 AND tc.published AND EXISTS (SELECT 1 FROM task_versions WHERE task_id = t.id)`, user, course)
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
		own := []ownProject{}
		if teaches {
			tasks, err = list(s.db, func(row *sql.Rows, t *courseTask) error {
				t.Shared = []sharedCopy{}
				return row.Scan(&t.Task, &t.Title, &t.Text, &t.Team, &t.Folder, &t.Due, &t.ShowSolution, &t.Project, &t.Solution, &t.Published, &t.Started, &t.Opened, &t.Begun, &t.Changed, &t.Created, &t.Language, &t.Origin)
			}, `SELECT t.id, p.name, t.text, t.team, tc.folder_id, tc.due, tc.show_solution, t.template_id, t.solution_id, tc.published AND EXISTS (SELECT 1 FROM task_versions WHERE task_id = t.id),
					(SELECT count(*) FROM copies c JOIN course_members cm ON cm.user_id = c.user_id AND cm.course_id = tc.course_id WHERE c.task_id = t.id),
					coalesce((SELECT time FROM opened WHERE user_id = ?2 AND task_id = t.id), 0), EXISTS (SELECT 1 FROM copies WHERE user_id = ?2 AND task_id = t.id), p.changed, t.created, coalesce(json_extract(p.summary, '$.language'), 'java'), t.origin_id IS NOT NULL
				FROM task_courses tc JOIN tasks t ON t.id = tc.task_id JOIN projects p ON p.id = t.template_id WHERE tc.course_id = ?1`, id, c.user.ID)
		} else {
			if in, err := has(s.db, learnsIn, id, c.user.ID); err != nil || !in {
				return nil, firstOf(err, errNotFound)
			}
			if own, err = s.ownProjects(id, c.user.ID); err != nil {
				return nil, err
			}
			tasks, err = s.studentTasks(id, c.user.ID)
		}
		if err != nil {
			return nil, err
		}
		for i := range tasks {
			if tasks[i].Files, err = s.filesOf(tasks[i].Task); err != nil {
				return nil, err
			}
		}
		folders, err := list(s.db, func(row *sql.Rows, f *folder) error { return row.Scan(&f.ID, &f.Parent, &f.Name) }, `SELECT id, parent_id, name FROM course_folders WHERE course_id = ?`, id)
		return fields{"folders": folders, "tasks": tasks, "own": own}, err
	})

	// Students choose the folder of their own projects.
	s.handle("PUT /api/courses/{id}/projects/{project}", loggedIn, func(c *call) (any, error) {
		course, project := c.PathValue("id"), c.PathValue("project")
		if in, err := has(s.db, learnsIn, course, c.user.ID); err != nil || !in {
			return nil, firstOf(err, errNotFound)
		}
		var in struct{ Folder *string }
		if err := c.read(&in); err != nil {
			return nil, err
		}
		if err := s.folderIn(in.Folder, course); err != nil {
			return nil, err
		}
		result, err := s.db.Exec(`UPDATE course_projects SET folder_id = ? WHERE project_id = ? AND course_id = ? AND project_id IN (SELECT id FROM projects WHERE owner_id = ?)`, in.Folder, project, course, c.user.ID)
		if err != nil {
			return nil, err
		}
		if count, _ := result.RowsAffected(); count == 0 {
			return nil, errNotFound
		}
		return ok, nil
	})

	// Opens the copy of the student, makes it or brings it up to date. With
	// ?project=, the copy of somebody who has invited them. Teachers of the
	// course can have a copy, too, to work along with the class. It has no end
	// and is in no table, since these have the members of the course.
	s.handle("POST /api/tasks/{id}/open", loggedIn, func(c *call) (any, error) {
		task := c.PathValue("id")
		if in, err := has(s.db, takesPart, task, c.user.ID); err != nil {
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

	// The own copy begins with the template again. What there was stays in the
	// history. Not in a software project, where others may have written it.
	s.handle("POST /api/tasks/{id}/restart", loggedIn, func(c *call) (any, error) {
		task := c.PathValue("id")
		if in, err := has(s.db, takesPart, task, c.user.ID); err != nil || !in {
			return nil, firstOf(err, errNotFound)
		}
		var project string
		var team bool
		if err := s.db.QueryRow(`SELECT c.project_id, t.team FROM copies c JOIN tasks t ON t.id = c.task_id WHERE c.task_id = ? AND c.user_id = ?`, task, c.user.ID).Scan(&project, &team); err != nil {
			return nil, err
		}
		if team {
			return nil, errDenied
		}
		return fields{"project": project}, s.restartCopy(task, project)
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
				coalesce((SELECT group_concat(k.name, ', ') FROM task_courses tc JOIN courses k ON k.id = tc.course_id JOIN `+places+` cm ON cm.course_id = k.id WHERE tc.task_id = t.id AND tc.published AND cm.user_id = c.user_id), ''),
				(SELECT max(coalesce(tc.due, 9000000000000000)) FROM task_courses tc JOIN `+places+` cm ON cm.course_id = tc.course_id AND cm.user_id = c.user_id WHERE tc.task_id = t.id AND tc.published),
				-- Not in the copy of a teacher, which the class may see on the wall.
				(?2 AND c.user_id <> ?3 OR EXISTS (SELECT 1 FROM task_courses tc JOIN `+places+` cm ON cm.course_id = tc.course_id WHERE tc.task_id = t.id AND cm.user_id = c.user_id AND tc.published AND tc.show_solution))
					AND (SELECT solution FROM task_versions WHERE task_id = t.id ORDER BY id DESC LIMIT 1) <> '{}'
			FROM copies c JOIN tasks t ON t.id = c.task_id JOIN projects p ON p.id = t.template_id WHERE c.project_id = ?1`, id, teachers(c.user), c.user.ID).Scan(&info.Task, &info.Title, &info.Text, &info.Team, &version, &conflicts, &info.Course, &info.Due, &info.Solution); err != nil {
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
		if info.Files, err = s.filesOf(info.Task); err != nil {
			return nil, err
		}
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

// restartCopy puts the template into a copy, in place of everything in it.
func (s *Server) restartCopy(task, project string) error {
	latest, err := s.latestVersion(task)
	if err != nil {
		return err
	}
	template, err := contentOf(latest.state)
	if err != nil {
		return err
	}
	// If the time has just ended, what there was then is what counts.
	s.endWorkingTimes()
	if err := s.commit(project, "auto", ""); err != nil {
		return err
	}
	err = s.rooms.change(project, func(doc *crdt.Doc, transact func(func(*crdt.Transaction))) {
		files, diagram, packages, directories := doc.GetMap("files"), doc.GetMap("diagram"), doc.GetMap("packages"), doc.GetMap("directories")
		// Reading within the transaction would wait for its end forever.
		had := map[*crdt.YMap][]string{files: files.Keys(), diagram: diagram.Keys(), packages: packages.Keys(), directories: directories.Keys()}
		transact(func(txn *crdt.Transaction) {
			for all, keys := range had {
				for _, key := range keys {
					all.Delete(txn, key)
				}
			}
			for path, text := range template.texts {
				files.Set(txn, path, newText(txn, text))
			}
			for path, data := range template.binaries {
				files.Set(txn, path, data)
			}
			for path, at := range template.positions {
				diagram.Set(txn, path, at.value())
			}
			for directory, properties := range template.packages {
				values := map[string]any{}
				for key, value := range properties {
					values[key] = value
				}
				packages.Set(txn, directory, values)
			}
			for directory := range template.directories {
				directories.Set(txn, directory, true)
			}
		})
	})
	if err != nil {
		return err
	}
	if err := s.commit(project, "auto", ""); err != nil {
		return err
	}
	return s.inTx(func(tx *sql.Tx) error {
		if _, err := tx.Exec(`UPDATE copies SET version_id = ?, conflicts = '[]' WHERE project_id = ?`, latest.id, project); err != nil {
			return err
		}
		if _, err := tx.Exec(`UPDATE projects SET summary = (SELECT p.summary FROM tasks t JOIN projects p ON p.id = t.template_id WHERE t.id = ?) WHERE id = ?`, task, project); err != nil {
			return err
		}
		// After the end, the results from before it stay for the teacher.
		_, err := tx.Exec(`DELETE FROM results WHERE project_id = ?1 AND (kind = 'late' OR NOT EXISTS (SELECT 1 FROM copy_due WHERE project_id = ?1 AND due BETWEEN 1 AND ?2))`, project, now())
		return err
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
