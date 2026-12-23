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
	case "template", "solution":
		may, err = has(s.db, `SELECT 1 FROM tasks t JOIN task_teachers tt ON tt.task_id = t.id WHERE ? IN (t.template_id, t.solution_id) AND tt.user_id = ?`, project, user.ID)
	case "copy":
		// Once the time to work on it is over.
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
	Folder  *string         `json:"folder"`
	Summary json.RawMessage `json:"summary"`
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
	s.rooms.recheck()
	if err := s.rooms.ws.CloseRoom(id, true); err != nil && !errors.Is(err, websocket.ErrRoomNotFound) {
		return err
	}
	s.removeRepo(id)
	return nil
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
			var summary string
			err := row.Scan(&p.ID, &p.Kind, &p.Name, &p.Changed, &p.Folder, &summary)
			p.Summary = json.RawMessage(summary)
			return err
		}, `SELECT p.id, p.kind, p.name, p.changed, l.folder_id, p.summary FROM projects p LEFT JOIN placements l ON l.project_id = p.id AND l.user_id = p.owner_id
			WHERE p.owner_id = ? AND p.kind IN ('private', 'copy') ORDER BY p.changed DESC`, c.user.ID)
		return fields{"folders": folders, "projects": projects}, err
	})

	s.handle("POST /api/projects", loggedIn, func(c *call) (any, error) {
		var in struct {
			Name    string
			Folder  *string
			Summary json.RawMessage
			State   []byte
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
		id := newID()
		err = s.inTx(func(tx *sql.Tx) error {
			if err := s.insertProject(tx, id, c.user.ID, "private", name, doc.EncodeStateAsUpdate(), in.Summary); err != nil {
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
		return s.projectInfo(c.PathValue("id"), c.user)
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
		return ok, s.removeProject(id)
	})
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
	}
	info.ID, info.MayWrite = id, level == mayWrite
	var ownerID string
	err = s.db.QueryRow(`SELECT p.kind, p.name, u.name, u.id,
		CASE p.kind WHEN 'copy' THEN (SELECT task_id FROM copies WHERE project_id = p.id) WHEN 'private' THEN NULL ELSE (SELECT id FROM tasks WHERE p.id IN (template_id, solution_id)) END FROM projects p JOIN users u ON u.id = p.owner_id WHERE p.id = ?`, id).Scan(&info.Kind, &info.Name, &info.Owner, &ownerID, &info.Task)
	info.Mine = ownerID == user.ID
	return info, err
}

func (s *Server) folderRoutes() {
	// ownFolder fails unless the user has that folder. "" is none.
	ownFolder := func(q querier, user string, id *string) error {
		if id == nil {
			return nil
		}
		var found string
		return q.QueryRow(`SELECT id FROM folders WHERE id = ? AND user_id = ?`, *id, user).Scan(&found)
	}

	s.handle("POST /api/folders", loggedIn, func(c *call) (any, error) {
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
		if err := ownFolder(s.db, c.user.ID, in.Parent); err != nil {
			return nil, err
		}
		id := newID()
		_, err = s.db.Exec(`INSERT INTO folders (id, user_id, parent_id, name) VALUES (?, ?, ?, ?)`, id, c.user.ID, in.Parent, name)
		return fields{"id": id}, err
	})

	// Renames a folder and moves it, both or one of them.
	s.handle("PATCH /api/folders/{id}", loggedIn, func(c *call) (any, error) {
		id := c.PathValue("id")
		var in struct {
			Name   *string
			Move   bool
			Parent *string
		}
		if err := c.read(&in); err != nil {
			return nil, err
		}
		return ok, s.inTx(func(tx *sql.Tx) error {
			if err := ownFolder(tx, c.user.ID, &id); err != nil {
				return err
			}
			if in.Name != nil {
				name, err := cleanName(*in.Name)
				if err != nil {
					return err
				}
				if _, err := tx.Exec(`UPDATE folders SET name = ? WHERE id = ?`, name, id); err != nil {
					return err
				}
			}
			if !in.Move {
				return nil
			}
			if err := ownFolder(tx, c.user.ID, in.Parent); err != nil {
				return err
			}
			// Not into itself, nor into a folder within it.
			var inside int
			if err := tx.QueryRow(`WITH RECURSIVE up(id) AS (SELECT ?1 UNION SELECT f.parent_id FROM folders f JOIN up ON f.id = up.id)
				SELECT count(*) FROM up WHERE id = ?2`, in.Parent, id).Scan(&inside); err != nil {
				return err
			}
			if inside > 0 {
				return errInvalid
			}
			_, err := tx.Exec(`UPDATE folders SET parent_id = ? WHERE id = ?`, in.Parent, id)
			return err
		})
	})

	// What is in a deleted folder moves to the one above.
	s.handle("DELETE /api/folders/{id}", loggedIn, func(c *call) (any, error) {
		id := c.PathValue("id")
		return ok, s.inTx(func(tx *sql.Tx) error {
			var parent *string
			if err := tx.QueryRow(`SELECT parent_id FROM folders WHERE id = ? AND user_id = ?`, id, c.user.ID).Scan(&parent); err != nil {
				return err
			}
			if _, err := tx.Exec(`UPDATE folders SET parent_id = ? WHERE parent_id = ?`, parent, id); err != nil {
				return err
			}
			if parent != nil {
				if _, err := tx.Exec(`UPDATE placements SET folder_id = ? WHERE folder_id = ?`, parent, id); err != nil {
					return err
				}
			}
			_, err := tx.Exec(`DELETE FROM folders WHERE id = ?`, id)
			return err
		})
	})
}
