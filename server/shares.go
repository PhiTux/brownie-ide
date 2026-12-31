package main

import (
	"database/sql"
	"log"
	"net/http"
	"slices"
	"time"
)

// A share lets a teacher into a project of somebody else: because the owner
// has invited them, or has allowed what they asked for. In software projects,
// students can invite each other as well. It gives the right to
// read and write until its time is over or one of the two ends it.

const (
	maxShare = 12 * 60 // minutes
	// How long teachers get in when their request is allowed, in minutes. The app names it.
	requested = 90
	// How long a request waits for an answer.
	requestTime = 45 * time.Minute
)

// sharing is what the bar at the top of the app shows.
type sharing struct {
	Project string `json:"project"`
	Name    string `json:"name"`
	// The guest, for the owner; the owner, for the guest.
	User   string `json:"user"`
	Person string `json:"person"`
	// asked, active, or open: the teacher is there without a share, as after
	// the working time.
	State   string `json:"state"`
	Until   *int64 `json:"until"`
	Minutes *int64 `json:"minutes"`
	Present bool   `json:"present"`
}

// candidates are those that the owner of a project may invite.
func (s *Server) candidates(project string, owner *User) ([]person, error) {
	query := `SELECT DISTINCT u.id, u.name FROM course_members cm JOIN courses c ON c.id = cm.course_id AND NOT c.archived
		JOIN course_teachers ct ON ct.course_id = c.id JOIN users u ON u.id = ct.user_id
		WHERE cm.user_id = ? AND u.role = 'teacher' AND NOT u.disabled ORDER BY u.name COLLATE NOCASE`
	if owner.Role == "teacher" {
		query = `SELECT id, name FROM users WHERE id <> ? AND role = 'teacher' AND NOT disabled ORDER BY name COLLATE NOCASE`
	}
	read := func(row *sql.Rows, p *person) error { return row.Scan(&p.ID, &p.Name) }
	people, err := list(s.db, read, query, owner.ID)
	if err != nil {
		return nil, err
	}
	// After the working time, the teachers of the course get in without it.
	over, err := has(s.db, `SELECT 1 FROM copy_due WHERE project_id = ? AND due > 0 AND due <= ?`, project, now())
	if err != nil {
		return nil, err
	}
	if over {
		people = []person{}
	}
	for i := range people {
		people[i].Teacher = true
	}
	mates, err := list(s.db, read, `SELECT user_id, name FROM copy_mates WHERE project_id = ? ORDER BY name COLLATE NOCASE`, project)
	return append(people, mates...), err
}

type person struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Teacher bool   `json:"teacher"`
}

// ownerOf returns whose project that is. Tasks and
// solutions belong to the teachers of a course and are not shared.
func (s *Server) ownerOf(project string) (owner, kind string, err error) {
	err = s.db.QueryRow(`SELECT owner_id, kind FROM projects WHERE id = ? AND kind IN ('private', 'copy')`, project).Scan(&owner, &kind)
	return
}

func (s *Server) shareRoutes() {
	s.mux.HandleFunc("GET /api/live", s.live.serve(s))

	s.handle("GET /api/shares", loggedIn, func(c *call) (any, error) {
		read := func(row *sql.Rows, r *sharing) error {
			return row.Scan(&r.Project, &r.Name, &r.User, &r.Person, &r.State, &r.Until, &r.Minutes)
		}
		const what = `SELECT p.id, p.name, u.id, u.name, CASE WHEN s.active THEN 'active' ELSE 'asked' END, s.until, s.minutes FROM shares s JOIN projects p ON p.id = s.project_id JOIN users guest ON guest.id = s.user_id
			AND (guest.role = 'teacher' OR EXISTS (SELECT 1 FROM copy_mates m WHERE m.project_id = s.project_id AND m.user_id = s.user_id)) `
		const valid = ` AND (NOT s.active OR s.until IS NULL OR s.until > ?) ORDER BY s.created`
		owned, err := list(s.db, read, what+`JOIN users u ON u.id = s.user_id WHERE p.owner_id = ?`+valid, c.user.ID, now())
		if err != nil {
			return nil, err
		}
		given, err := list(s.db, read, what+`JOIN users u ON u.id = p.owner_id WHERE s.user_id = ?`+valid, c.user.ID, now())
		if err != nil {
			return nil, err
		}
		// Who is there right now. The server knows that, whatever a browser says.
		for _, at := range s.rooms.present() {
			if i := slices.IndexFunc(owned, func(r sharing) bool { return r.Project == at.project && r.User == at.user }); i >= 0 {
				owned[i].Present = true
				continue
			}
			visitor := sharing{Project: at.project, User: at.user, State: "open", Present: true}
			err := s.db.QueryRow(`SELECT p.name, u.name FROM projects p, users u WHERE p.id = ? AND p.owner_id = ? AND p.kind IN ('private', 'template', 'copy') AND u.id = ? AND u.id <> p.owner_id`,
				at.project, c.user.ID, at.user).Scan(&visitor.Name, &visitor.Person)
			if err == nil {
				owned = append(owned, visitor)
			} else if err != sql.ErrNoRows {
				return nil, err
			}
		}
		return fields{"owned": owned, "given": given}, nil
	})

	s.handle("GET /api/projects/{id}/people", loggedIn, func(c *call) (any, error) {
		if owner, _, err := s.ownerOf(c.PathValue("id")); err != nil || owner != c.user.ID {
			return nil, firstOf(err, errNotFound)
		}
		return s.candidates(c.PathValue("id"), c.user)
	})

	// A teacher asks to be let in. Only for tasks: whoever does not know of a
	// private project learns nothing here.
	s.handle("POST /api/projects/{id}/request", teachers, func(c *call) (any, error) {
		id := c.PathValue("id")
		teaches, err := has(s.db, `SELECT 1 FROM copy_teachers WHERE project_id = ? AND user_id = ?`, id, c.user.ID)
		if err != nil || !teaches {
			return nil, firstOf(err, errNotFound)
		}
		if level, err := s.accessTo(id, c.user); err != nil || level > mayNothing {
			return ok, err
		}
		if _, err := s.db.Exec(`INSERT INTO shares (project_id, user_id, active, minutes, created) VALUES (?1, ?2, 0, ?3, ?4)
			ON CONFLICT DO UPDATE SET active = 0, minutes = ?3, until = NULL, created = ?4`, id, c.user.ID, requested, now()); err != nil {
			return nil, err
		}
		return ok, s.sharesChanged(id, c.user.ID)
	})

	// The owner allows what was asked for, or invites.
	s.handle("PUT /api/projects/{id}/shares/{user}", loggedIn, func(c *call) (any, error) {
		var in struct {
			Allow   bool
			Minutes *int64 // nil: until it is ended
		}
		if err := c.read(&in); err != nil {
			return nil, err
		}
		id, user := c.PathValue("id"), c.PathValue("user")
		if owner, _, err := s.ownerOf(id); err != nil || owner != c.user.ID {
			return nil, firstOf(err, errNotFound)
		}
		if in.Allow {
			result, err := s.db.Exec(`UPDATE shares SET active = 1, until = ?1 + minutes * 60000 WHERE project_id = ?2 AND user_id = ?3 AND NOT active
				AND EXISTS (SELECT 1 FROM copy_teachers ct WHERE ct.project_id = ?2 AND ct.user_id = ?3)`, now(), id, user)
			if err != nil {
				return nil, err
			}
			if count, _ := result.RowsAffected(); count == 0 {
				return nil, refuse(http.StatusConflict, "request-over")
			}
			return ok, s.sharesChanged(id, user)
		}
		var until *int64
		if in.Minutes != nil {
			if *in.Minutes < 1 || *in.Minutes > maxShare {
				return nil, errInvalid
			}
			end := now() + *in.Minutes*60_000
			until = &end
		}
		people, err := s.candidates(id, c.user)
		if err != nil {
			return nil, err
		}
		if !slices.ContainsFunc(people, func(p person) bool { return p.ID == user }) {
			return nil, errNotFound
		}
		if _, err := s.db.Exec(`INSERT INTO shares (project_id, user_id, active, minutes, until, created) VALUES (?1, ?2, 1, ?3, ?4, ?5)
			ON CONFLICT DO UPDATE SET active = 1, minutes = ?3, until = ?4`, id, user, in.Minutes, until, now()); err != nil {
			return nil, err
		}
		return ok, s.sharesChanged(id, user)
	})

	// Either of the two ends it, also a request.
	s.handle("DELETE /api/projects/{id}/shares/{user}", loggedIn, func(c *call) (any, error) {
		id, user := c.PathValue("id"), c.PathValue("user")
		if user != c.user.ID {
			if owner, _, err := s.ownerOf(id); err != nil || owner != c.user.ID {
				return nil, firstOf(err, errNotFound)
			}
		}
		if _, err := s.db.Exec(`DELETE FROM shares WHERE project_id = ? AND user_id = ?`, id, user); err != nil {
			return nil, err
		}
		s.rooms.recheck()
		return ok, s.sharesChanged(id, user)
	})
}

// sharesChanged tells the owner and the teacher.
func (s *Server) sharesChanged(project, user string) error {
	owner, _, err := s.ownerOf(project)
	if err != nil {
		return err
	}
	s.live.notify(owner, user)
	return nil
}

// endShares removes what is over. recheck has to follow.
func (s *Server) endShares() {
	type key struct{ project, user string }
	over, err := list(s.db, func(row *sql.Rows, k *key) error { return row.Scan(&k.project, &k.user) },
		`DELETE FROM shares WHERE active AND until <= ?1 OR NOT active AND created <= ?2 RETURNING project_id, user_id`, now(), now()-requestTime.Milliseconds())
	if err != nil {
		log.Printf("ending shares: %v", err)
	}
	for _, k := range over {
		if err := s.sharesChanged(k.project, k.user); err != nil {
			log.Printf("ending shares: %v", err)
		}
	}
}
