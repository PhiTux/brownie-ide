package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/reearth/ygo/crdt"
	"github.com/reearth/ygo/provider/websocket"
)

type access int

const (
	mayNothing access = iota
	mayRead
	mayWrite
)

// accessTo is the one place that decides who may open which project.
func (s *Server) accessTo(project string, user *User) (access, error) {
	var owner, kind string
	if err := s.db.QueryRow(`SELECT owner_id, kind FROM projects WHERE id = ?`, project).Scan(&owner, &kind); err != nil {
		return mayNothing, err
	}
	if owner == user.ID {
		return mayWrite, nil
	}
	var may bool
	var err error
	if user.Role != "teacher" {
		// Students can let each other into software projects only.
		may, err = has(s.db, `SELECT 1 FROM shares JOIN copy_mates USING (project_id, user_id) WHERE project_id = ? AND user_id = ? AND active AND (until IS NULL OR until > ?)`, project, user.ID, now())
		if may && err == nil {
			return mayWrite, nil
		}
		return mayNothing, err
	}
	switch kind {
	case "private", "template", "solution":
		// Tasks belong to all teachers of their courses. Those are copies, so
		// that nobody else gets into a private project this way.
		may, err = has(s.db, `SELECT 1 FROM tasks t JOIN task_teachers tt ON tt.task_id = t.id WHERE ? IN (t.template_id, t.solution_id) AND tt.user_id = ?`, project, user.ID)
	case "copy":
		// Once the time to work on it is over, or if it has no end.
		may, err = has(s.db, `SELECT 1 FROM copy_due d JOIN copy_teachers ct USING (project_id) WHERE project_id = ? AND d.due <= ? AND ct.user_id = ?`, project, now(), user.ID)
	}
	if !may && err == nil {
		may, err = has(s.db, `SELECT 1 FROM shares WHERE project_id = ? AND user_id = ? AND active AND (until IS NULL OR until > ?)`, project, user.ID, now())
	}
	if may && err == nil {
		return mayWrite, nil
	}
	return mayNothing, err
}

// need fails if the user may not do that with the project of the request.
// Whoever may not even read it does not learn that it exists.
func (s *Server) need(c *call, level access) error {
	has, err := s.accessTo(c.PathValue("id"), c.user)
	if err != nil {
		return err
	}
	if has == mayNothing {
		return errNotFound
	}
	if has < level {
		return errDenied
	}
	return nil
}

type projectEntry struct {
	ID      string          `json:"id"`
	Kind    string          `json:"kind"`
	Name    string          `json:"name"`
	Changed int64           `json:"changed"`
	Created int64           `json:"created"`
	Folder  *string         `json:"folder"`
	Summary json.RawMessage `json:"summary"`
	// For teachers: what there is of it.
	Task     *string `json:"task"`
	Solution *string `json:"solution"`
	// Those that have got a copy as a task.
	Courses []string `json:"courses"`
}

type folder struct {
	ID     string  `json:"id"`
	Parent *string `json:"parent"`
	Name   string  `json:"name"`
}

func (s *Server) insertProject(tx *sql.Tx, id, owner, kind, name string, state []byte, summary json.RawMessage) error {
	if len(summary) == 0 {
		summary = json.RawMessage(`{}`)
	}
	time := now()
	if _, err := tx.Exec(`INSERT INTO projects (id, owner_id, kind, name, summary, created, changed, size, dirty) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		id, owner, kind, name, string(summary), time, time, len(state), time); err != nil {
		return err
	}
	_, err := tx.Exec(`INSERT INTO updates (project_id, data) VALUES (?, ?)`, id, state)
	return err
}

// removeProject deletes a project for good, with all its versions.
func (s *Server) removeProject(id string) error {
	if _, err := s.db.Exec(`DELETE FROM projects WHERE id = ?`, id); err != nil {
		return err
	}
	return s.forget([]string{id})
}

// forget is for projects that are no longer in the database.
func (s *Server) forget(projects []string) error {
	s.rooms.recheck()
	var problems error
	for _, id := range projects {
		if err := s.rooms.ws.CloseRoom(id, true); err != nil && !errors.Is(err, websocket.ErrRoomNotFound) {
			problems = errors.Join(problems, err)
		}
		s.removeRepo(id)
	}
	return problems
}

// place puts a project into a folder of the user, or into none.
func place(q querier, user, project string, folder *string) error {
	if folder == nil || *folder == "" {
		_, err := q.Exec(`DELETE FROM placements WHERE user_id = ? AND project_id = ?`, user, project)
		return err
	}
	result, err := q.Exec(`INSERT INTO placements (user_id, project_id, folder_id) SELECT ?, ?, id FROM folders WHERE id = ? AND user_id = ?
		ON CONFLICT DO UPDATE SET folder_id = excluded.folder_id`, user, project, *folder, user)
	if err != nil {
		return err
	}
	if count, _ := result.RowsAffected(); count == 0 {
		return errNotFound
	}
	return nil
}

func checkSummary(summary json.RawMessage) error {
	if len(summary) > 100_000 || (len(summary) > 0 && (summary[0] != '{' || !json.Valid(summary))) {
		return errInvalid
	}
	return nil
}

func (s *Server) projectRoutes() {
	s.historyRoutes()
	s.folderRoutes()
	s.mux.Handle("GET /api/sync/{room}", s.rooms)

	s.handle("GET /api/projects", loggedIn, func(c *call) (any, error) {
		folders, err := list(s.db, func(row *sql.Rows, f *folder) error { return row.Scan(&f.ID, &f.Parent, &f.Name) },
			`SELECT id, parent_id, name FROM folders WHERE user_id = ? ORDER BY name COLLATE NOCASE`, c.user.ID)
		if err != nil {
			return nil, err
		}
		projects, err := list(s.db, func(row *sql.Rows, p *projectEntry) error {
			var summary, courses string
			err := row.Scan(&p.ID, &p.Kind, &p.Name, &p.Changed, &p.Created, &p.Folder, &summary, &p.Task, &p.Solution, &courses)
			p.Summary = json.RawMessage(summary)
			return errors.Join(err, json.Unmarshal([]byte(courses), &p.Courses))
		}, `SELECT p.id, p.kind, p.name, p.changed, p.created, l.folder_id, p.summary, t.id, t.solution_id,
				(SELECT json_group_array(name) FROM (SELECT DISTINCT c.name FROM tasks made JOIN task_courses tc ON tc.task_id = made.id JOIN courses c ON c.id = tc.course_id WHERE made.origin_id = p.id AND NOT c.archived ORDER BY c.name COLLATE NOCASE))
			FROM projects p LEFT JOIN placements l ON l.project_id = p.id AND l.user_id = p.owner_id LEFT JOIN tasks t ON t.template_id = p.id
			WHERE p.owner_id = ?1 AND (p.kind = 'private' AND NOT EXISTS (
				-- Those that a student has begun in a course are there.
				SELECT 1 FROM course_projects cp JOIN course_members cm ON cm.course_id = cp.course_id AND cm.user_id = ?1
				JOIN courses c ON c.id = cp.course_id AND NOT c.archived WHERE cp.project_id = p.id) OR p.kind = 'copy' AND NOT EXISTS (
				-- Copies are with the tasks of a course, as long as there is one.
				SELECT 1 FROM copies cp JOIN task_courses tc ON tc.task_id = cp.task_id AND tc.published
				JOIN `+places+` cm ON cm.course_id = tc.course_id AND cm.user_id = ?1
				JOIN courses c ON c.id = tc.course_id AND NOT c.archived WHERE cp.project_id = p.id))
			ORDER BY p.changed DESC`, c.user.ID)
		return fields{"folders": folders, "projects": projects}, err
	})

	s.handle("POST /api/projects", loggedIn, func(c *call) (any, error) {
		var in struct {
			Name    string
			Folder  *string
			Summary json.RawMessage
			State   []byte
			// Of a student who begins it among the tasks there, or of a teacher who
			// makes a new task. Folder is one of the course then.
			Course string
		}
		// Base64 takes a third more.
		if err := json.NewDecoder(http.MaxBytesReader(c.w, c.Body, maxProjectSize*3/2)).Decode(&in); err != nil {
			var tooLarge *http.MaxBytesError
			if errors.As(err, &tooLarge) {
				return nil, refuse(http.StatusRequestEntityTooLarge, "too-large")
			}
			return nil, errInvalid
		}
		if len(in.State) > maxProjectSize {
			return nil, refuse(http.StatusRequestEntityTooLarge, "too-large")
		}
		name, err := cleanName(in.Name)
		if err != nil {
			return nil, err
		}
		if err := checkSummary(in.Summary); err != nil {
			return nil, err
		}
		doc, err := openState(in.State)
		if err != nil || incomplete(doc) {
			return nil, errInvalid
		}
		kind := "private"
		if in.Course != "" {
			may := func() (bool, error) { return has(s.db, learnsIn, in.Course, c.user.ID) }
			if c.user.Role == "teacher" {
				kind, may = "template", func() (bool, error) { return s.teaches(in.Course, c.user.ID) }
			}
			if may, err := may(); err != nil || !may {
				return nil, firstOf(err, errDenied)
			}
			if err := s.folderIn(in.Folder, in.Course); err != nil {
				return nil, err
			}
		}
		id := newID()
		err = s.inTx(func(tx *sql.Tx) error {
			if err := s.insertProject(tx, id, c.user.ID, kind, name, doc.EncodeStateAsUpdate(), in.Summary); err != nil {
				return err
			}
			if kind == "template" {
				// A task from the start, as a draft, without a private project it comes from.
				task := newID()
				if _, err := tx.Exec(`INSERT INTO tasks (id, owner_id, text, template_id, created) VALUES (?, ?, '', ?, ?)`, task, c.user.ID, id, now()); err != nil {
					return err
				}
				_, err := tx.Exec(`INSERT INTO task_courses (task_id, course_id, folder_id) VALUES (?, ?, ?)`, task, in.Course, in.Folder)
				return err
			}
			if _, err := tx.Exec(missingTasks+` AND p.id = ?`, id); err != nil {
				return err
			}
			if in.Course != "" {
				_, err := tx.Exec(`INSERT INTO course_projects (project_id, course_id, folder_id, opened) VALUES (?, ?, ?, ?)`, id, in.Course, in.Folder, now())
				return err
			}
			return place(tx, c.user.ID, id, in.Folder)
		})
		return fields{"id": id}, err
	})

	s.handle("GET /api/projects/{id}", loggedIn, func(c *call) (any, error) {
		if err := s.need(c, mayRead); err != nil {
			return nil, err
		}
		id := c.PathValue("id")
		if err := s.noteOpened(c.user.ID, `SELECT task_id FROM copies WHERE project_id = ?1 UNION SELECT id FROM tasks WHERE ?1 IN (template_id, solution_id)`, id); err != nil {
			return nil, err
		}
		if _, err := s.db.Exec(`UPDATE course_projects SET opened = ? WHERE project_id = ? AND project_id IN (SELECT id FROM projects WHERE owner_id = ?)`, now(), id, c.user.ID); err != nil {
			return nil, err
		}
		return s.projectInfo(id, c.user)
	})

	s.handle("GET /api/projects/{id}/files", loggedIn, func(c *call) (any, error) {
		if err := s.need(c, mayRead); err != nil {
			return nil, err
		}
		content, err := s.rooms.content(c.PathValue("id"))
		if err != nil {
			return nil, err
		}
		return content.files(), nil
	})

	// The browser tells what the overview shows, since it knows Java.
	s.handle("PUT /api/projects/{id}/summary", loggedIn, func(c *call) (any, error) {
		if err := s.need(c, mayWrite); err != nil {
			return nil, err
		}
		var in struct {
			Name    string
			Summary json.RawMessage
		}
		if err := c.read(&in); err != nil {
			return nil, err
		}
		if err := checkSummary(in.Summary); err != nil {
			return nil, err
		}
		name, err := cleanName(in.Name)
		if err != nil {
			return nil, err
		}
		_, err = s.db.Exec(`UPDATE projects SET name = ?, summary = ? WHERE id = ?`, name, string(in.Summary), c.PathValue("id"))
		return ok, err
	})

	s.handle("PUT /api/projects/{id}/name", loggedIn, func(c *call) (any, error) {
		if err := s.need(c, mayWrite); err != nil {
			return nil, err
		}
		var in struct{ Name string }
		if err := c.read(&in); err != nil {
			return nil, err
		}
		name, err := cleanName(in.Name)
		if err != nil {
			return nil, err
		}
		return ok, s.renameProject(c.PathValue("id"), name)
	})

	s.handle("PUT /api/projects/{id}/folder", loggedIn, func(c *call) (any, error) {
		if err := s.need(c, mayRead); err != nil {
			return nil, err
		}
		var in struct{ Folder *string }
		if err := c.read(&in); err != nil {
			return nil, err
		}
		return ok, place(s.db, c.user.ID, c.PathValue("id"), in.Folder)
	})

	s.handle("DELETE /api/projects/{id}", loggedIn, func(c *call) (any, error) {
		id := c.PathValue("id")
		var owner, kind string
		if err := s.db.QueryRow(`SELECT owner_id, kind FROM projects WHERE id = ?`, id).Scan(&owner, &kind); err != nil {
			return nil, err
		}
		if owner != c.user.ID {
			return nil, errNotFound
		}
		if kind != "private" {
			return nil, errDenied
		}
		return ok, s.removeTask(id)
	})
}

// removeTask deletes a project with its solution. What students have made of
// it stays theirs, as a project of their own.
func (s *Server) removeTask(project string) error {
	var gone []string
	err := s.inTx(func(tx *sql.Tx) (err error) {
		gone, err = dropTask(tx, project)
		return err
	})
	if err != nil {
		return err
	}
	return s.forget(gone)
}

// dropTask is removeTask in the database. It returns the projects that are
// gone, for forget.
func dropTask(tx *sql.Tx, project string) ([]string, error) {
	var solution *string
	if err := tx.QueryRow(`SELECT solution_id FROM tasks WHERE template_id = ?`, project).Scan(&solution); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}
	const copies = `(SELECT c.project_id FROM copies c JOIN tasks t ON t.id = c.task_id WHERE t.template_id IN (?1, ?2))`
	for _, query := range []string{
		`UPDATE projects SET kind = 'private' WHERE id IN ` + copies,
		`DELETE FROM results WHERE project_id IN ` + copies,
		`DELETE FROM copies WHERE project_id IN ` + copies,
		`DELETE FROM tasks WHERE template_id = ?1`,
		// A former project of its own has a row as well.
		`DELETE FROM tasks WHERE template_id = ?2`,
		`DELETE FROM projects WHERE id IN (?1, ?2)`,
	} {
		if _, err := tx.Exec(query, project, solution); err != nil {
			return nil, err
		}
	}
	gone := []string{project}
	if solution != nil {
		gone = append(gone, *solution)
	}
	// The copies of teachers are now projects like their others.
	_, err := tx.Exec(missingTasks)
	return gone, err
}

func (s *Server) renameProject(id, name string) error {
	if _, err := s.db.Exec(`UPDATE projects SET name = ? WHERE id = ?`, name, id); err != nil {
		return err
	}
	return s.rooms.change(id, func(doc *crdt.Doc, transact func(func(*crdt.Transaction))) {
		info := doc.GetMap("info")
		transact(func(txn *crdt.Transaction) { info.Set(txn, "name", name) })
	})
}

// projectInfo is what the workspace needs to know besides the content.
func (s *Server) projectInfo(id string, user *User) (any, error) {
	level, err := s.accessTo(id, user)
	if err != nil {
		return nil, err
	}
	var info struct {
		ID       string  `json:"id"`
		Kind     string  `json:"kind"`
		Name     string  `json:"name"`
		Owner    string  `json:"owner"`
		Mine     bool    `json:"mine"`
		MayWrite bool    `json:"mayWrite"`
		Task     *string `json:"task"`
		// Whether the owner is one.
		Student bool `json:"student"`
		// Whose task it is, or belongs to, or where a student has begun it.
		Course *string `json:"course"`
		// Of a solution: the project it belongs to.
		Project *string `json:"project"`
		// Of a project, if the user may open it.
		Solution *string `json:"solution"`
		// Of a private project: the courses that have a copy as a task.
		Tasks []madeTask `json:"tasks"`
	}
	info.ID, info.MayWrite = id, level == mayWrite
	var ownerID string
	// A solution has the name of its project.
	err = s.db.QueryRow(`SELECT p.kind, coalesce(main.name, p.name), u.name, u.id, main.id,
			CASE WHEN p.kind = 'copy' THEN (SELECT task_id FROM copies WHERE project_id = p.id) ELSE (SELECT task_id FROM task_teachers WHERE task_id = t.id AND user_id = ?2 AND ?3) END, t.solution_id, u.role = 'student',
			coalesce((SELECT k.name FROM task_courses tc JOIN courses k ON k.id = tc.course_id WHERE tc.task_id = coalesce(t.id, (SELECT task_id FROM copies WHERE project_id = p.id))),
				(SELECT k.name FROM course_projects cp JOIN courses k ON k.id = cp.course_id AND NOT k.archived JOIN course_members cm ON cm.course_id = k.id AND cm.user_id = p.owner_id WHERE cp.project_id = p.id))
		FROM projects p JOIN users u ON u.id = p.owner_id
		LEFT JOIN tasks t ON p.kind IN ('private', 'template') AND t.template_id = p.id OR p.kind = 'solution' AND t.solution_id = p.id
		LEFT JOIN projects main ON p.kind = 'solution' AND main.id = t.template_id WHERE p.id = ?1`, id, user.ID, user.Role == "teacher").Scan(&info.Kind, &info.Name, &info.Owner, &ownerID, &info.Project, &info.Task, &info.Solution, &info.Student, &info.Course)
	if info.Task == nil || info.Kind != "private" && info.Kind != "template" {
		info.Solution = nil
	}
	info.Mine = ownerID == user.ID
	info.Tasks = []madeTask{}
	if err == nil && info.Mine && info.Kind == "private" {
		info.Tasks, err = list(s.db, func(row *sql.Rows, t *madeTask) error { return row.Scan(&t.ID, &t.Name, &t.Year, &t.Project) },
			`SELECT c.id, c.name, c.year, CASE WHEN EXISTS (SELECT 1 FROM course_teachers WHERE course_id = c.id AND user_id = ?2) THEN made.template_id END
			FROM tasks made JOIN task_courses tc ON tc.task_id = made.id JOIN courses c ON c.id = tc.course_id
			WHERE made.origin_id = ?1 AND NOT c.archived ORDER BY c.year DESC, c.name COLLATE NOCASE`, id, user.ID)
	}
	return info, err
}

// madeTask is a course with a task that was made of a private project.
type madeTask struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Year string `json:"year"`
	// The one of the course, if the user may open it.
	Project *string `json:"project"`
}

func (s *Server) folderRoutes() {
	s.foldersAt("/api/folders", loggedIn, "folders", "user_id", []string{"placements"}, func(c *call) (string, error) { return c.user.ID, nil }, func(string) error { return nil })
	s.foldersAt("/api/courses/{id}/folders", teachers, "course_folders", "course_id", []string{"task_courses", "course_projects"}, s.requestedCourse, s.courseChanged)
}

// foldersAt has the folders in one of the two tables. contents are the
// tables that tell what is in them. owner is whose folders the request is about.
func (s *Server) foldersAt(path string, allowed who, table, column string, contents []string, owner func(c *call) (string, error), changed func(owner string) error) {
	// own fails unless that folder is one of them. nil is none.
	own := func(q querier, whose string, id *string) error {
		if id == nil {
			return nil
		}
		var found string
		return q.QueryRow(`SELECT id FROM `+table+` WHERE id = ? AND `+column+` = ?`, *id, whose).Scan(&found)
	}

	s.handle("POST "+path, allowed, func(c *call) (any, error) {
		whose, err := owner(c)
		if err != nil {
			return nil, err
		}
		var in struct {
			Name   string
			Parent *string
		}
		if err := c.read(&in); err != nil {
			return nil, err
		}
		name, err := cleanName(in.Name)
		if err != nil {
			return nil, err
		}
		if err := own(s.db, whose, in.Parent); err != nil {
			return nil, err
		}
		id := newID()
		if _, err = s.db.Exec(`INSERT INTO `+table+` (id, `+column+`, parent_id, name) VALUES (?, ?, ?, ?)`, id, whose, in.Parent, name); err != nil {
			return nil, err
		}
		return fields{"id": id}, changed(whose)
	})

	// Renames a folder and moves it, both or one of them.
	s.handle("PATCH "+path+"/{folder}", allowed, func(c *call) (any, error) {
		whose, err := owner(c)
		if err != nil {
			return nil, err
		}
		id := c.PathValue("folder")
		var in struct {
			Name   *string
			Move   bool
			Parent *string
		}
		if err := c.read(&in); err != nil {
			return nil, err
		}
		err = s.inTx(func(tx *sql.Tx) error {
			if err := own(tx, whose, &id); err != nil {
				return err
			}
			if in.Name != nil {
				name, err := cleanName(*in.Name)
				if err != nil {
					return err
				}
				if _, err := tx.Exec(`UPDATE `+table+` SET name = ? WHERE id = ?`, name, id); err != nil {
					return err
				}
			}
			if !in.Move {
				return nil
			}
			if err := own(tx, whose, in.Parent); err != nil {
				return err
			}
			// Not into itself, nor into a folder within it.
			var inside int
			if err := tx.QueryRow(`WITH RECURSIVE up(id) AS (SELECT ?1 UNION SELECT f.parent_id FROM `+table+` f JOIN up ON f.id = up.id)
				SELECT count(*) FROM up WHERE id = ?2`, in.Parent, id).Scan(&inside); err != nil {
				return err
			}
			if inside > 0 {
				return errInvalid
			}
			_, err := tx.Exec(`UPDATE `+table+` SET parent_id = ? WHERE id = ?`, in.Parent, id)
			return err
		})
		if err != nil {
			return nil, err
		}
		return ok, changed(whose)
	})

	// What is in a deleted folder moves to the one above.
	s.handle("DELETE "+path+"/{folder}", allowed, func(c *call) (any, error) {
		whose, err := owner(c)
		if err != nil {
			return nil, err
		}
		id := c.PathValue("folder")
		err = s.inTx(func(tx *sql.Tx) error {
			var parent *string
			if err := tx.QueryRow(`SELECT parent_id FROM `+table+` WHERE id = ? AND `+column+` = ?`, id, whose).Scan(&parent); err != nil {
				return err
			}
			if _, err := tx.Exec(`UPDATE `+table+` SET parent_id = ? WHERE parent_id = ?`, parent, id); err != nil {
				return err
			}
			if parent != nil {
				for _, contents := range contents {
					if _, err := tx.Exec(`UPDATE `+contents+` SET folder_id = ? WHERE folder_id = ?`, parent, id); err != nil {
						return err
					}
				}
			}
			_, err := tx.Exec(`DELETE FROM `+table+` WHERE id = ?`, id)
			return err
		})
		if err != nil {
			return nil, err
		}
		return ok, changed(whose)
	})
}
