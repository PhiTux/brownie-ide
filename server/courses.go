package main

import (
	"database/sql"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"
)

type course struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Year     string `json:"year"`
	Archived bool   `json:"archived"`
	// Whether the user is one of its teachers.
	Mine     bool     `json:"mine"`
	Members  int      `json:"members"`
	Teachers []string `json:"teachers"`
}

type courseTeacher struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Substitute bool   `json:"substitute"`
}

type courseMember struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Login string `json:"login"`
	Seen  int64  `json:"seen"`
}

func (s *Server) teaches(course, user string) (bool, error) {
	return has(s.db, `SELECT 1 FROM course_teachers WHERE course_id = ? AND user_id = ?`, course, user)
}

// requestedCourse is the course of the request. All teachers and administrators may
// change every course, tasks belong to those who teach in it.
func (s *Server) requestedCourse(c *call) (string, error) {
	id := c.PathValue("id")
	return id, s.courseExists(id)
}

func (s *Server) courseExists(id string) error {
	exists, err := has(s.db, `SELECT 1 FROM courses WHERE id = ?`, id)
	if err == nil && !exists {
		err = errNotFound
	}
	return err
}

// codeMinutes is how long a code can be seen and used, about one lesson.
const codeMinutes = 90

// newCode is short, for a class to copy from the board. So wrong ones are
// counted, see guesses.
func newCode() string { return strings.ToUpper(strings.ReplaceAll(newPassword(), "-", "")[:4]) }

// guesses limits how many wrong codes all guests together can try. There are
// 900,000 codes, so finding one takes days.
type guesses struct {
	mu    sync.Mutex
	since time.Time
	wrong int
}

const guessesPerMinute = 10

func (g *guesses) allowed() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if time.Since(g.since) > time.Minute {
		g.since, g.wrong = time.Now(), 0
	}
	return g.wrong < guessesPerMinute
}

func (g *guesses) failed() {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.wrong++
}

func (s *Server) join(q querier, code, user string) (string, error) {
	var id string
	err := q.QueryRow(`SELECT id FROM courses WHERE code = ? AND code_until > ? AND archived = 0`, code, now()).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", refuse(http.StatusForbidden, "code-wrong")
	}
	if err != nil {
		return "", err
	}
	_, err = q.Exec(`INSERT OR IGNORE INTO course_members (course_id, user_id) VALUES (?, ?)`, id, user)
	return id, err
}

func cleanCode(code string) string {
	return strings.ToUpper(strings.NewReplacer(" ", "", "-", "").Replace(code))
}

func (s *Server) courseRoutes() {
	s.handle("GET /api/courses", loggedIn, func(c *call) (any, error) {
		names, err := s.db.Query(`SELECT ct.course_id, u.name FROM course_teachers ct JOIN users u ON u.id = ct.user_id ORDER BY ct.substitute, u.name COLLATE NOCASE`)
		if err != nil {
			return nil, err
		}
		defer names.Close()
		teachers := map[string][]string{}
		for names.Next() {
			var id, name string
			if err := names.Scan(&id, &name); err != nil {
				return nil, err
			}
			teachers[id] = append(teachers[id], name)
		}
		query := `SELECT c.id, c.name, c.year, c.archived, EXISTS (SELECT 1 FROM course_teachers WHERE course_id = c.id AND user_id = ?1),
			(SELECT count(*) FROM course_members WHERE course_id = c.id) FROM courses c`
		if !staff(c.user) {
			query += ` WHERE c.archived = 0 AND c.id IN (SELECT course_id FROM course_members WHERE user_id = ?1)`
		}
		return list(s.db, func(row *sql.Rows, k *course) error {
			err := row.Scan(&k.ID, &k.Name, &k.Year, &k.Archived, &k.Mine, &k.Members)
			if k.Teachers = teachers[k.ID]; k.Teachers == nil {
				k.Teachers = []string{}
			}
			return err
		}, query+` ORDER BY c.archived, c.year DESC, c.name COLLATE NOCASE`, c.user.ID)
	})

	readCourse := func(c *call, name, year *string) error {
		if len(*year) > 20 {
			return errInvalid
		}
		*year = strings.TrimSpace(*year)
		var err error
		*name, err = cleanName(*name)
		return err
	}

	s.handle("POST /api/courses", staff, func(c *call) (any, error) {
		var in struct{ Name, Year string }
		if err := c.read(&in); err != nil {
			return nil, err
		}
		if err := readCourse(c, &in.Name, &in.Year); err != nil {
			return nil, err
		}
		id := newID()
		return fields{"id": id}, s.inTx(func(tx *sql.Tx) error {
			if _, err := tx.Exec(`INSERT INTO courses (id, name, year, created) VALUES (?, ?, ?, ?)`, id, in.Name, in.Year, now()); err != nil {
				return err
			}
			if c.user.Role != "teacher" {
				return nil
			}
			_, err := tx.Exec(`INSERT INTO course_teachers (course_id, user_id) VALUES (?, ?)`, id, c.user.ID)
			return err
		})
	})

	s.handle("GET /api/courses/{id}", staff, func(c *call) (any, error) {
		id := c.PathValue("id")
		var k course
		var code *string
		var until *int64
		if err := s.db.QueryRow(`SELECT id, name, year, archived, code, code_until FROM courses WHERE id = ?`, id).Scan(&k.ID, &k.Name, &k.Year, &k.Archived, &code, &until); err != nil {
			return nil, err
		}
		mine, err := s.teaches(id, c.user.ID)
		if err != nil {
			return nil, err
		}
		if until == nil || *until <= now() {
			code, until = nil, nil
		}
		teachers, err := list(s.db, func(row *sql.Rows, t *courseTeacher) error { return row.Scan(&t.ID, &t.Name, &t.Substitute) },
			`SELECT u.id, u.name, ct.substitute FROM course_teachers ct JOIN users u ON u.id = ct.user_id WHERE ct.course_id = ? ORDER BY ct.substitute, u.name COLLATE NOCASE`, id)
		if err != nil {
			return nil, err
		}
		members, err := list(s.db, func(row *sql.Rows, m *courseMember) error { return row.Scan(&m.ID, &m.Name, &m.Login, &m.Seen) },
			`SELECT u.id, u.name, u.login, u.seen FROM course_members cm JOIN users u ON u.id = cm.user_id WHERE cm.course_id = ? ORDER BY u.name COLLATE NOCASE`, id)
		if err != nil {
			return nil, err
		}
		return fields{"id": k.ID, "name": k.Name, "year": k.Year, "archived": k.Archived, "code": code, "codeUntil": until, "mine": mine, "teachers": teachers, "members": members}, nil
	})

	s.handle("PATCH /api/courses/{id}", staff, func(c *call) (any, error) {
		id, err := s.requestedCourse(c)
		if err != nil {
			return nil, err
		}
		var in struct {
			Name, Year string
			Archived   bool
		}
		if err := s.db.QueryRow(`SELECT name, year, archived FROM courses WHERE id = ?`, id).Scan(&in.Name, &in.Year, &in.Archived); err != nil {
			return nil, err
		}
		if err := c.read(&in); err != nil {
			return nil, err
		}
		if err := readCourse(c, &in.Name, &in.Year); err != nil {
			return nil, err
		}
		_, err = s.db.Exec(`UPDATE courses SET name = ?, year = ?, archived = ? WHERE id = ?`, in.Name, in.Year, in.Archived, id)
		return ok, err
	})

	// The students keep what they have made in it.
	s.handle("DELETE /api/courses/{id}", staff, func(c *call) (any, error) {
		id, err := s.requestedCourse(c)
		if err != nil {
			return nil, err
		}
		var gone []string
		err = s.inTx(func(tx *sql.Tx) (err error) {
			gone, err = dropCourse(tx, id)
			return err
		})
		if err != nil {
			return nil, err
		}
		return ok, s.forget(gone)
	})

	s.handle("POST /api/courses/{id}/code", staff, func(c *call) (any, error) {
		id, err := s.requestedCourse(c)
		if err != nil {
			return nil, err
		}
		// Those that are over may be used again.
		if _, err := s.db.Exec(`UPDATE courses SET code = NULL, code_until = NULL WHERE code_until <= ?`, now()); err != nil {
			return nil, err
		}
		// Another course may have the same one.
		for range 20 {
			code := newCode()
			result, err := s.db.Exec(`UPDATE OR IGNORE courses SET code = ?, code_until = ? WHERE id = ?`, code, now()+codeMinutes*60_000, id)
			if err != nil {
				return nil, err
			}
			if count, _ := result.RowsAffected(); count == 1 {
				return fields{"code": code}, nil
			}
		}
		return nil, errors.New("no free course code")
	})

	s.handle("DELETE /api/courses/{id}/code", staff, func(c *call) (any, error) {
		id, err := s.requestedCourse(c)
		if err != nil {
			return nil, err
		}
		_, err = s.db.Exec(`UPDATE courses SET code = NULL, code_until = NULL WHERE id = ?`, id)
		return ok, err
	})

	// Teachers enter themselves as a substitute, or others.
	s.handle("PUT /api/courses/{id}/teachers/{user}", staff, func(c *call) (any, error) {
		id, err := s.requestedCourse(c)
		if err != nil {
			return nil, err
		}
		user := c.PathValue("user")
		var in struct{ Substitute bool }
		if err := c.read(&in); err != nil {
			return nil, err
		}
		result, err := s.db.Exec(`INSERT INTO course_teachers (course_id, user_id, substitute) SELECT c.id, u.id, ? FROM courses c, users u WHERE c.id = ? AND u.id = ? AND u.role = 'teacher'
			ON CONFLICT DO UPDATE SET substitute = excluded.substitute`, in.Substitute, id, user)
		if err != nil {
			return nil, err
		}
		if count, _ := result.RowsAffected(); count == 0 {
			return nil, errNotFound
		}
		s.rooms.recheck()
		return ok, nil
	})

	s.handle("DELETE /api/courses/{id}/teachers/{user}", staff, func(c *call) (any, error) {
		id, err := s.requestedCourse(c)
		if err != nil {
			return nil, err
		}
		err = s.inTx(func(tx *sql.Tx) error {
			if _, err := tx.Exec(`DELETE FROM course_teachers WHERE course_id = ? AND user_id = ?`, id, c.PathValue("user")); err != nil {
				return err
			}
			if left, err := has(tx, `SELECT 1 FROM course_teachers WHERE course_id = ?`, id); err != nil {
				return err
			} else if !left {
				return refuse(http.StatusConflict, "last-teacher")
			}
			return nil
		})
		s.rooms.recheck()
		return ok, err
	})

	// Adds students: those with an account by id, others with a new one.
	s.handle("POST /api/courses/{id}/members", staff, func(c *call) (any, error) {
		id, err := s.requestedCourse(c)
		if err != nil {
			return nil, err
		}
		var in struct {
			Users []string
			New   []newUser
		}
		if err := c.read(&in); err != nil {
			return nil, err
		}
		if len(in.Users)+len(in.New) > 500 {
			return nil, errInvalid
		}
		for i := range in.New {
			in.New[i].Role, in.New[i].Admin = "student", false
		}
		created, err := s.createUsers(in.New, func(tx *sql.Tx, created []*createdUser) error {
			for _, u := range created {
				in.Users = append(in.Users, u.ID)
			}
			for _, user := range in.Users {
				if _, err := tx.Exec(`INSERT OR IGNORE INTO course_members (course_id, user_id) SELECT ?, id FROM users WHERE id = ? AND role = 'student'`, id, user); err != nil {
					return err
				}
			}
			return nil
		})
		s.rooms.recheck()
		return created, err
	})

	s.handle("DELETE /api/courses/{id}/members/{user}", staff, func(c *call) (any, error) {
		id, err := s.requestedCourse(c)
		if err != nil {
			return nil, err
		}
		_, err = s.db.Exec(`DELETE FROM course_members WHERE course_id = ? AND user_id = ?`, id, c.PathValue("user"))
		s.rooms.recheck()
		return ok, err
	})

	s.handle("POST /api/join", loggedIn, func(c *call) (any, error) {
		if c.user.Role != "student" {
			return nil, errDenied
		}
		var in struct{ Code string }
		if err := c.read(&in); err != nil {
			return nil, err
		}
		key := "\x00join " + c.user.ID
		if !s.attempts.allowed(key) {
			return nil, refuse(http.StatusTooManyRequests, "slow-down")
		}
		_, err := s.join(s.db, cleanCode(in.Code), c.user.ID)
		s.attempts.record(key, err == nil)
		return ok, err
	})

	// An account of one's own, for whoever has the code of a course.
	s.handle("POST /api/register", anyone, func(c *call) (any, error) {
		var in struct{ Code, Name, Login, Password string }
		if err := c.read(&in); err != nil {
			return nil, err
		}
		if in.Password == "" || in.Login == "" {
			return nil, errInvalid
		}
		if !s.guesses.allowed() {
			return nil, refuse(http.StatusTooManyRequests, "slow-down")
		}
		code := cleanCode(in.Code)
		// First the code, so that nobody without one learns which names are taken.
		if known, err := has(s.db, `SELECT 1 FROM courses WHERE code = ? AND code_until > ? AND archived = 0`, code, now()); err != nil {
			return nil, err
		} else if !known {
			s.guesses.failed()
			return nil, refuse(http.StatusForbidden, "code-wrong")
		}
		created, err := s.createUsers([]newUser{{Name: in.Name, Login: in.Login, Role: "student", Password: in.Password}}, func(tx *sql.Tx, created []*createdUser) error {
			_, err := s.join(tx, code, created[0].ID)
			return err
		})
		if err != nil {
			return nil, err
		}
		return ok, s.startSession(c, created[0].ID, false)
	})
}

// dropCourse deletes a course with its tasks. They are copies, and what
// students have made of them stays theirs. It returns the projects that are
// gone, for forget.
func dropCourse(tx *sql.Tx, id string) ([]string, error) {
	tasks, err := strings1(tx, `SELECT t.template_id FROM task_courses tc JOIN tasks t ON t.id = tc.task_id WHERE tc.course_id = ?`, id)
	if err != nil {
		return nil, err
	}
	var gone []string
	for _, task := range tasks {
		dropped, err := dropTask(tx, task)
		if err != nil {
			return nil, err
		}
		gone = append(gone, dropped...)
	}
	_, err = tx.Exec(`DELETE FROM courses WHERE id = ?`, id)
	return gone, err
}
