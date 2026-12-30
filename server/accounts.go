package main

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"golang.org/x/crypto/argon2"
	"golang.org/x/text/unicode/norm"
)

type User struct {
	ID        string `json:"id"`
	Login     string `json:"login"`
	Name      string `json:"name"`
	Role      string `json:"role"`
	Admin     bool   `json:"admin"`
	Disabled  bool   `json:"disabled"`
	Temporary bool   `json:"temporary"`
	Seen      int64  `json:"seen"`
	Created   int64  `json:"created"`
	// Whether the account has a password here, and where else one can log in for it, such as "iserv".
	HasPassword bool     `json:"hasPassword"`
	External    []string `json:"external"`
}

const userColumns = `u.id, u.login, u.name, u.role, u.admin, u.disabled, coalesce(p.temporary, 0), u.seen, u.created, p.user_id IS NOT NULL,
	coalesce((SELECT group_concat(DISTINCT kind) FROM identities WHERE user_id = u.id), '')
	FROM users u LEFT JOIN passwords p ON p.user_id = u.id`

func scanUser(row interface{ Scan(...any) error }, u *User) error {
	var external string
	err := row.Scan(&u.ID, &u.Login, &u.Name, &u.Role, &u.Admin, &u.Disabled, &u.Temporary, &u.Seen, &u.Created, &u.HasPassword, &external)
	u.External = strings.FieldsFunc(external, func(r rune) bool { return r == ',' })
	return err
}

func (s *Server) user(id string) (*User, error) {
	u := new(User)
	return u, scanUser(s.db.QueryRow(`SELECT `+userColumns+` WHERE u.id = ?`, id), u)
}

// ---- passwords ----

// 19 MB and two rounds, as OWASP recommends for Argon2id.
const hashMemory, hashRounds = 19 * 1024, 2

func (s *Server) hash(password string, salt []byte) []byte {
	s.hashing <- struct{}{}
	defer func() { <-s.hashing }()
	return argon2.IDKey([]byte(norm.NFC.String(password)), salt, hashRounds, hashMemory, 1, 32)
}

func (s *Server) hashNew(password string) string {
	salt := make([]byte, 16)
	_, _ = rand.Read(salt)
	b64 := base64.RawStdEncoding.EncodeToString
	return fmt.Sprintf("$argon2id$v=19$m=%d,t=%d,p=1$%s$%s", hashMemory, hashRounds, b64(salt), b64(s.hash(password, salt)))
}

func (s *Server) hashMatches(stored, password string) bool {
	parts := strings.Split(stored, "$")
	if len(parts) != 6 || parts[3] != fmt.Sprintf("m=%d,t=%d,p=1", hashMemory, hashRounds) {
		return false
	}
	salt, err1 := base64.RawStdEncoding.DecodeString(parts[4])
	want, err2 := base64.RawStdEncoding.DecodeString(parts[5])
	return err1 == nil && err2 == nil && subtle.ConstantTimeCompare(s.hash(password, salt), want) == 1
}

// A password to hand out on paper: no letters that look alike.
func newPassword() string {
	const letters = "abcdefghjkmnpqrstuvwxyz23456789"
	var b strings.Builder
	for i := range 11 {
		if i == 3 || i == 7 {
			b.WriteByte('-')
			continue
		}
		n, _ := rand.Int(rand.Reader, big.NewInt(int64(len(letters))))
		b.WriteByte(letters[n.Int64()])
	}
	return b.String()
}

func checkPassword(password string) error {
	if n := utf8.RuneCountInString(password); n < 8 || n > 200 {
		return refuse(http.StatusBadRequest, "password-short")
	}
	return nil
}

// attempts slows down guessing. It counts per account and not per address,
// since a whole school often shares one.
type attempts struct {
	mu     sync.Mutex
	failed map[string]*attempt
}

type attempt struct {
	count int
	until time.Time
}

const freeAttempts = 8

func (a *attempts) allowed(login string) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	entry := a.failed[strings.ToLower(login)]
	return entry == nil || entry.count < freeAttempts || time.Now().After(entry.until)
}

func (a *attempts) record(login string, success bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	login = strings.ToLower(login)
	if success {
		delete(a.failed, login)
		return
	}
	if a.failed == nil || len(a.failed) > 10_000 {
		a.failed = map[string]*attempt{}
	}
	entry := a.failed[login]
	if entry == nil || time.Since(entry.until) > time.Hour {
		entry = &attempt{}
		a.failed[login] = entry
	}
	entry.count++
	entry.until = time.Now().Add(30 * time.Second)
}

// ---- sessions ----

const cookieName = "brownie"

// How long somebody stays logged in without doing anything.
const (
	sessionTime     = 12 * time.Hour
	longSessionTime = 60 * 24 * time.Hour
)

func (s *Server) startSession(c *call, userID string, stay bool) error {
	token := rand.Text()
	hashed := sha256.Sum256([]byte(token))
	if _, err := s.db.Exec(`UPDATE users SET seen = ? WHERE id = ?`, now(), userID); err != nil {
		return err
	}
	if _, err := s.db.Exec(`INSERT INTO sessions (token, user_id, seen, stay) VALUES (?, ?, ?, ?)`, hashed[:], userID, now(), stay); err != nil {
		return err
	}
	cookie := &http.Cookie{Name: cookieName, Value: token, Path: "/", HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: isSecure(c.Request)}
	if stay {
		cookie.MaxAge = int(longSessionTime / time.Second)
	}
	http.SetCookie(c.w, cookie)
	return nil
}

func tokenOf(r *http.Request) []byte {
	cookie, err := r.Cookie(cookieName)
	if err != nil {
		return nil
	}
	hashed := sha256.Sum256([]byte(cookie.Value))
	return hashed[:]
}

// userOf returns who sent the request, or nil.
func (s *Server) userOf(r *http.Request) (*User, error) {
	token := tokenOf(r)
	if token == nil {
		return nil, nil
	}
	var id string
	var seen int64
	var stay bool
	err := s.db.QueryRow(`SELECT user_id, seen, stay FROM sessions WHERE token = ?`, token).Scan(&id, &seen, &stay)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	} else if err != nil {
		return nil, err
	}
	limit := sessionTime
	if stay {
		limit = longSessionTime
	}
	if now()-seen > limit.Milliseconds() {
		_, err := s.db.Exec(`DELETE FROM sessions WHERE token = ?`, token)
		return nil, err
	}
	if now()-seen > (5 * time.Minute).Milliseconds() {
		if _, err := s.db.Exec(`UPDATE sessions SET seen = ? WHERE token = ?`, now(), token); err != nil {
			return nil, err
		}
		if _, err := s.db.Exec(`UPDATE users SET seen = ? WHERE id = ?`, now(), id); err != nil {
			return nil, err
		}
	}
	u, err := s.user(id)
	if err != nil || u.Disabled {
		return nil, err
	}
	return u, nil
}

// logOut ends the sessions of a user, except the one of the request, if any.
func (s *Server) logOut(userID string, except []byte) error {
	if except == nil {
		except = []byte{}
	}
	_, err := s.db.Exec(`DELETE FROM sessions WHERE user_id = ? AND token != ?`, userID, except)
	s.rooms.recheck()
	return err
}

// ---- accounts ----

var loginPattern = regexp.MustCompile(`^[\p{L}\p{N}][\p{L}\p{N}._-]{1,49}$`)

func cleanName(name string) (string, error) {
	name = strings.Join(strings.Fields(norm.NFC.String(name)), " ")
	if name == "" || utf8.RuneCountInString(name) > 100 {
		return "", refuse(http.StatusBadRequest, "name-invalid")
	}
	return name, nil
}

func cleanLogin(login string) (string, error) {
	login = strings.ToLower(norm.NFC.String(strings.TrimSpace(login)))
	if !loginPattern.MatchString(login) {
		return "", refuse(http.StatusBadRequest, "login-invalid")
	}
	return login, nil
}

var umlauts = strings.NewReplacer("ä", "ae", "ö", "oe", "ü", "ue", "ß", "ss")

// suggestLogin makes "mira.beispiel" of "Mira Beispiel".
func suggestLogin(name string) string {
	var b strings.Builder
	for _, r := range norm.NFD.String(umlauts.Replace(strings.ToLower(norm.NFC.String(name)))) {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9', r == '-':
			b.WriteRune(r)
		case r == ' ' || r == '.' || r == '_':
			b.WriteByte('.')
		}
	}
	login := strings.Trim(b.String(), ".-")
	if len(login) > 40 {
		login = login[:40]
	}
	if len(login) < 2 {
		login = "konto"
	}
	return login
}

func loginTaken(q querier, login, except string) (bool, error) {
	var count int
	err := q.QueryRow(`SELECT count(*) FROM users WHERE school_id = 1 AND login = ? AND id != ?`, login, except).Scan(&count)
	return count > 0, err
}

type newUser struct {
	Name     string `json:"name"`
	Login    string `json:"login"`
	Role     string `json:"role"`
	Admin    bool   `json:"admin"`
	Password string `json:"password"`
	// Whether the password has to be changed at the first login. One that is made up always has to.
	Temporary bool `json:"temporary"`
}

type createdUser struct {
	User
	Password string `json:"password,omitempty"`
}

// prepareUser checks an account to be made and hashes its password, which
// takes too long to do it in the transaction.
func (s *Server) prepareUser(n *newUser) (hash string, temporary bool, err error) {
	if n.Name, err = cleanName(n.Name); err != nil {
		return
	}
	if n.Login != "" {
		if n.Login, err = cleanLogin(n.Login); err != nil {
			return
		}
	}
	temporary = n.Temporary
	if n.Password == "" {
		n.Password, temporary = newPassword(), true
	} else if err = checkPassword(n.Password); err != nil {
		return
	}
	return s.hashNew(n.Password), temporary, nil
}

// freeLogin adds a number to the login if it is taken.
func freeLogin(q querier, base string) (string, error) {
	for i := 1; ; i++ {
		login := base
		if i > 1 {
			login = fmt.Sprint(base, i)
		}
		if taken, err := loginTaken(q, login, ""); err != nil || !taken {
			return login, err
		}
	}
}

// addUser makes an account. Without a hash it has no password.
func addUser(tx *sql.Tx, n *newUser, hash string, temporary bool) (*createdUser, error) {
	if n.Login == "" {
		var err error
		if n.Login, err = freeLogin(tx, suggestLogin(n.Name)); err != nil {
			return nil, err
		}
	} else if taken, err := loginTaken(tx, n.Login, ""); err != nil {
		return nil, err
	} else if taken {
		return nil, refuse(http.StatusConflict, "login-taken")
	}
	u := &createdUser{User: User{ID: newID(), Login: n.Login, Name: n.Name, Role: n.Role, Admin: n.Admin, Temporary: temporary, Created: now(), HasPassword: hash != "", External: []string{}}, Password: n.Password}
	if _, err := tx.Exec(`INSERT INTO users (id, login, name, role, admin, created) VALUES (?, ?, ?, ?, ?, ?)`, u.ID, u.Login, u.Name, u.Role, u.Admin, u.Created); err != nil {
		return nil, err
	}
	if hash == "" {
		return u, nil
	}
	_, err := tx.Exec(`INSERT INTO passwords (user_id, hash, temporary) VALUES (?, ?, ?)`, u.ID, hash, temporary)
	return u, err
}

// createUsers makes accounts, all or none.
func (s *Server) createUsers(users []newUser, also func(tx *sql.Tx, created []*createdUser) error) ([]*createdUser, error) {
	type prepared struct {
		hash      string
		temporary bool
	}
	ready := make([]prepared, len(users))
	errs := make([]error, len(users))
	var wait sync.WaitGroup
	for i := range users {
		wait.Go(func() { ready[i].hash, ready[i].temporary, errs[i] = s.prepareUser(&users[i]) })
	}
	wait.Wait()
	if err := errors.Join(errs...); err != nil {
		return nil, err
	}
	created := []*createdUser{}
	err := s.inTx(func(tx *sql.Tx) error {
		for i := range users {
			u, err := addUser(tx, &users[i], ready[i].hash, ready[i].temporary)
			if err != nil {
				return err
			}
			created = append(created, u)
		}
		if also == nil {
			return nil
		}
		return also(tx, created)
	})
	return created, err
}

// mayManage: administrators manage everybody, teachers the students.
func mayManage(by *User, role string) bool {
	return by.Admin || (by.Role == "teacher" && role == "student")
}

func (s *Server) managed(c *call) (*User, error) {
	u, err := s.user(c.PathValue("id"))
	if err == nil && !mayManage(c.user, u.Role) {
		err = errDenied
	}
	return u, err
}

// keepAdmin fails if there would be nobody left to manage the accounts. One
// with a password, who gets in even if the login from elsewhere doesn't work.
func keepAdmin(tx *sql.Tx) error {
	var admins int
	if err := tx.QueryRow(`SELECT count(*) FROM users u JOIN passwords p ON p.user_id = u.id WHERE u.admin = 1 AND u.disabled = 0`).Scan(&admins); err != nil {
		return err
	}
	if admins == 0 {
		return refuse(http.StatusConflict, "last-admin")
	}
	return nil
}

// maxID is more than any id has.
const maxID = 64

// userSettings is how the app looks and speaks. nil: never chosen.
type userSettings struct {
	Theme    *string `json:"theme"`
	Language *string `json:"language"`
	Scopes   *bool   `json:"scopes"`
	// How projects and tasks are listed.
	View     *string `json:"view"`
	Sort     *string `json:"sort"`
	TaskSort *string `json:"taskSort"`
}

func normalLogin(login string) string {
	return strings.ToLower(norm.NFC.String(strings.TrimSpace(login)))
}

// checkLogin returns whose login and password these are. Only the passwords
// that Brownie keeps itself count.
func (s *Server) checkLogin(login, password string) (id string, err error) {
	login = normalLogin(login)
	if !s.attempts.allowed(login) {
		return "", refuse(http.StatusTooManyRequests, "slow-down")
	}
	id, err = s.ownLogin(login, password)
	s.attempts.record(login, id != "")
	return id, err
}

// ownLogin is checkLogin without counting the attempts.
func (s *Server) ownLogin(login, password string) (id string, err error) {
	var hash string
	var disabled bool
	err = s.db.QueryRow(`SELECT u.id, p.hash, u.disabled FROM users u JOIN passwords p ON p.user_id = u.id WHERE u.school_id = 1 AND u.login = ?`, login).Scan(&id, &hash, &disabled)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}
	right := err == nil && s.hashMatches(hash, password)
	if err != nil {
		s.hash(password, make([]byte, 16)) // so that it takes as long as for an account that exists
	}
	if !right || disabled {
		return "", refuse(http.StatusForbidden, "login-wrong")
	}
	return id, nil
}

func (s *Server) accountRoutes() {
	s.handle("GET /api/me", anyone, func(c *call) (any, error) {
		var school string
		if err := s.db.QueryRow(`SELECT name FROM schools WHERE id = 1`).Scan(&school); err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
		var course, taskFolder, folder *string
		var settings *userSettings
		if c.user != nil {
			settings = new(userSettings)
			if err := s.db.QueryRow(`SELECT course_id, task_folder, folder, theme, language, scopes, list_view, list_sort, task_sort FROM users WHERE id = ?`, c.user.ID).Scan(&course, &taskFolder, &folder, &settings.Theme, &settings.Language, &settings.Scopes, &settings.View, &settings.Sort, &settings.TaskSort); err != nil {
				return nil, err
			}
		}
		external, err := strings1(s.db, `SELECT kind FROM sign_ins WHERE active`)
		if err != nil {
			return nil, err
		}
		return fields{"user": c.user, "setup": s.setup != "", "school": school, "external": external, "course": course, "taskFolder": taskFolder, "folder": folder, "settings": settings}, nil
	})

	// Changes what is told in the request.
	s.handle("PUT /api/me/settings", loggedIn, func(c *call) (any, error) {
		var in userSettings
		if err := c.read(&in); err != nil {
			return nil, err
		}
		for _, choice := range []struct {
			value   *string
			allowed []string
		}{
			{in.Theme, []string{"light", "dark", "system"}},
			{in.Language, []string{"de", "en"}},
			{in.View, []string{"cards", "rows"}},
			{in.Sort, []string{"changed", "created", "name"}},
			{in.TaskSort, []string{"changed", "created", "name"}},
		} {
			if choice.value != nil && !slices.Contains(choice.allowed, *choice.value) {
				return nil, errInvalid
			}
		}
		_, err := s.db.Exec(`UPDATE users SET theme = coalesce(?, theme), language = coalesce(?, language), scopes = coalesce(?, scopes),
			list_view = coalesce(?, list_view), list_sort = coalesce(?, list_sort), task_sort = coalesce(?, task_sort) WHERE id = ?`, in.Theme, in.Language, in.Scopes, in.View, in.Sort, in.TaskSort, c.user.ID)
		return ok, err
	})

	// The course and the folder whose tasks the user looks at, to begin there the next time.
	s.handle("PUT /api/me/course", loggedIn, func(c *call) (any, error) {
		var in struct {
			Course string
			Folder *string
		}
		if err := c.read(&in); err != nil {
			return nil, err
		}
		if in.Folder != nil && len(*in.Folder) > maxID {
			return nil, errInvalid
		}
		_, err := s.db.Exec(`UPDATE users SET course_id = ?1, task_folder = ?3 WHERE id = ?2 AND EXISTS (SELECT 1 FROM course_members WHERE course_id = ?1 AND user_id = ?2 UNION ALL SELECT 1 FROM course_teachers WHERE course_id = ?1 AND user_id = ?2)`, in.Course, c.user.ID, in.Folder)
		return ok, err
	})

	// The same among the user's own projects.
	s.handle("PUT /api/me/folder", loggedIn, func(c *call) (any, error) {
		var in struct{ Folder *string }
		if err := c.read(&in); err != nil {
			return nil, err
		}
		if in.Folder != nil && len(*in.Folder) > maxID {
			return nil, errInvalid
		}
		_, err := s.db.Exec(`UPDATE users SET folder = ? WHERE id = ?`, in.Folder, c.user.ID)
		return ok, err
	})

	var setupLock sync.Mutex
	s.handle("POST /api/setup", anyone, func(c *call) (any, error) {
		var in struct {
			Code, School string
			newUser
		}
		if err := c.read(&in); err != nil {
			return nil, err
		}
		setupLock.Lock()
		defer setupLock.Unlock()
		if s.setup == "" {
			return nil, errNotFound
		}
		if !s.attempts.allowed("\x00setup") {
			return nil, refuse(http.StatusTooManyRequests, "slow-down")
		}
		right := subtle.ConstantTimeCompare([]byte(strings.ToLower(strings.TrimSpace(in.Code))), []byte(s.setup)) == 1
		s.attempts.record("\x00setup", right)
		if !right {
			return nil, refuse(http.StatusForbidden, "code-wrong")
		}
		school, err := cleanName(in.School)
		if err != nil {
			return nil, err
		}
		if in.Password == "" || in.Login == "" {
			return nil, errInvalid
		}
		in.newUser.Admin = true
		if in.Role != "admin" {
			in.Role = "teacher"
		}
		if _, err := s.db.Exec(`INSERT INTO schools (id, name) VALUES (1, ?) ON CONFLICT DO UPDATE SET name = excluded.name`, school); err != nil {
			return nil, err
		}
		created, err := s.createUsers([]newUser{in.newUser}, nil)
		if err != nil {
			return nil, err
		}
		s.setup = ""
		return ok, s.startSession(c, created[0].ID, false)
	})

	s.handle("PUT /api/settings/school", admins, func(c *call) (any, error) {
		var in struct{ Name string }
		if err := c.read(&in); err != nil {
			return nil, err
		}
		name, err := cleanName(in.Name)
		if err != nil {
			return nil, err
		}
		_, err = s.db.Exec(`UPDATE schools SET name = ? WHERE id = 1`, name)
		return fields{"name": name}, err
	})

	s.handle("POST /api/login", anyone, func(c *call) (any, error) {
		var in struct {
			Login, Password string
			Stay            bool
		}
		if err := c.read(&in); err != nil {
			return nil, err
		}
		if _, err := s.db.Exec(`DELETE FROM sessions WHERE seen < ?`, now()-longSessionTime.Milliseconds()); err != nil {
			return nil, err
		}
		id, person, err := s.checkAnywhere(c.Context(), in.Login, in.Password)
		if err != nil {
			return nil, err
		}
		if person == nil {
			return ok, s.startSession(c, id, in.Stay)
		}
		id, pending, err := s.arrive(person)
		if err != nil {
			return nil, s.explained(err)
		}
		if pending {
			setShortCookie(c.w, c.Request, pendingCookie, s.signIns.wait(*person, in.Stay))
			return fields{"pending": true}, nil
		}
		return ok, s.enter(c, id, in.Stay)
	})

	s.handle("POST /api/logout", anyone, func(c *call) (any, error) {
		if token := tokenOf(c.Request); token != nil {
			if _, err := s.db.Exec(`DELETE FROM sessions WHERE token = ?`, token); err != nil {
				return nil, err
			}
			http.SetCookie(c.w, &http.Cookie{Name: cookieName, Path: "/", MaxAge: -1, HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: isSecure(c.Request)})
			s.rooms.recheck()
		}
		return ok, nil
	})

	s.handle("POST /api/password", loggedIn, func(c *call) (any, error) {
		var in struct{ Old, New string }
		if err := c.read(&in); err != nil {
			return nil, err
		}
		var hash string
		if err := s.db.QueryRow(`SELECT hash FROM passwords WHERE user_id = ?`, c.user.ID).Scan(&hash); err != nil {
			return nil, err
		}
		// Who has a temporary password has just logged in with it.
		if !c.user.Temporary {
			if !s.attempts.allowed(c.user.Login) {
				return nil, refuse(http.StatusTooManyRequests, "slow-down")
			}
			right := s.hashMatches(hash, in.Old)
			s.attempts.record(c.user.Login, right)
			if !right {
				return nil, refuse(http.StatusForbidden, "password-wrong")
			}
		}
		if err := checkPassword(in.New); err != nil {
			return nil, err
		}
		if c.user.Temporary && s.hashMatches(hash, in.New) {
			return nil, refuse(http.StatusBadRequest, "password-same")
		}
		if _, err := s.db.Exec(`UPDATE passwords SET hash = ?, temporary = 0 WHERE user_id = ?`, s.hashNew(in.New), c.user.ID); err != nil {
			return nil, err
		}
		return ok, s.logOut(c.user.ID, tokenOf(c.Request))
	})

	s.handle("GET /api/users", staff, func(c *call) (any, error) {
		type place struct{ user, course string }
		places, err := list(s.db, func(row *sql.Rows, p *place) error { return row.Scan(&p.user, &p.course) },
			`SELECT user_id, course_id FROM course_members UNION SELECT user_id, course_id FROM course_teachers`)
		if err != nil {
			return nil, err
		}
		courses := map[string][]string{}
		for _, p := range places {
			courses[p.user] = append(courses[p.user], p.course)
		}
		type note struct{ user, text string }
		notes, err := list(s.db, func(row *sql.Rows, n *note) error { return row.Scan(&n.user, &n.text) }, `SELECT user_id, text FROM notes`)
		if err != nil {
			return nil, err
		}
		noted := map[string]string{}
		for _, n := range notes {
			noted[n.user] = n.text
		}
		type listed struct {
			User
			// Shared by all teachers and administrators.
			Note string `json:"note"`
			// The courses they learn or teach in.
			Courses []string `json:"courses"`
		}
		return list(s.db, func(row *sql.Rows, u *listed) error {
			err := scanUser(row, &u.User)
			u.Note = noted[u.ID]
			if u.Courses = courses[u.ID]; u.Courses == nil {
				u.Courses = []string{}
			}
			return err
		}, `SELECT `+userColumns+` ORDER BY u.name COLLATE NOCASE`)
	})

	// Each ?course= is one that all of them come into: students to learn,
	// teachers to teach.
	s.handle("POST /api/users", staff, func(c *call) (any, error) {
		var in []newUser
		if err := c.read(&in); err != nil {
			return nil, err
		}
		if len(in) == 0 || len(in) > 500 {
			return nil, errInvalid
		}
		for i := range in {
			if err := checkRole(c.user, &in[i].Role, &in[i].Admin); err != nil {
				return nil, err
			}
		}
		courses := c.URL.Query()["course"]
		for _, course := range courses {
			if err := s.courseExists(course); err != nil {
				return nil, err
			}
		}
		return s.createUsers(in, func(tx *sql.Tx, created []*createdUser) error {
			for _, course := range courses {
				for _, u := range created {
					for _, query := range []string{
						`INSERT OR IGNORE INTO course_members (course_id, user_id) SELECT ?, id FROM users WHERE id = ? AND role = 'student'`,
						`INSERT OR IGNORE INTO course_teachers (course_id, user_id) SELECT ?, id FROM users WHERE id = ? AND role = 'teacher'`,
					} {
						if _, err := tx.Exec(query, course, u.ID); err != nil {
							return err
						}
					}
				}
			}
			return nil
		})
	})

	s.handle("PATCH /api/users/{id}", staff, func(c *call) (any, error) {
		u, err := s.managed(c)
		if err != nil {
			return nil, err
		}
		in := newUser{Name: u.Name, Login: u.Login, Role: u.Role, Admin: u.Admin}
		disabled := struct {
			*newUser
			Disabled *bool `json:"disabled"`
		}{&in, &u.Disabled}
		if err := c.read(&disabled); err != nil {
			return nil, err
		}
		if in.Name, err = cleanName(in.Name); err != nil {
			return nil, err
		}
		if in.Login, err = cleanLogin(in.Login); err != nil {
			return nil, err
		}
		if err := checkRole(c.user, &in.Role, &in.Admin); err != nil {
			return nil, err
		}
		err = s.inTx(func(tx *sql.Tx) error {
			if in.Role != u.Role {
				if _, err := leaveCourses(tx, u.ID, nil); err != nil {
					return err
				}
			}
			if taken, err := loginTaken(tx, in.Login, u.ID); err != nil {
				return err
			} else if taken {
				return refuse(http.StatusConflict, "login-taken")
			}
			if _, err := tx.Exec(`UPDATE users SET name = ?, login = ?, role = ?, admin = ?, disabled = ? WHERE id = ?`, in.Name, in.Login, in.Role, in.Admin, u.Disabled, u.ID); err != nil {
				return err
			}
			if _, err := tx.Exec(missingTasks+` AND u.id = ?`, u.ID); err != nil {
				return err
			}
			return keepAdmin(tx)
		})
		s.rooms.recheck()
		return ok, err
	})

	// The note about somebody, which all teachers and administrators share.
	// An empty one is removed. Before is the one that was changed: if somebody
	// else has written another one since, that stays.
	s.handle("PUT /api/users/{id}/note", staff, func(c *call) (any, error) {
		var in struct{ Text, Before string }
		if err := c.read(&in); err != nil {
			return nil, err
		}
		if in.Text = strings.TrimSpace(in.Text); utf8.RuneCountInString(in.Text) > 2000 {
			return nil, errInvalid
		}
		u, err := s.user(c.PathValue("id"))
		if err != nil {
			return nil, err
		}
		return ok, s.inTx(func(tx *sql.Tx) error {
			var has string
			if err := tx.QueryRow(`SELECT text FROM notes WHERE user_id = ?`, u.ID).Scan(&has); err != nil && !errors.Is(err, sql.ErrNoRows) {
				return err
			}
			if has != in.Before && has != in.Text {
				return refuse(http.StatusConflict, "note-changed")
			}
			if in.Text == "" {
				_, err = tx.Exec(`DELETE FROM notes WHERE user_id = ?`, u.ID)
			} else {
				_, err = tx.Exec(`INSERT INTO notes (user_id, text) VALUES (?, ?) ON CONFLICT DO UPDATE SET text = excluded.text`, u.ID, in.Text)
			}
			return err
		})
	})

	s.handle("POST /api/users/{id}/password", staff, func(c *call) (any, error) {
		u, err := s.managed(c)
		if err != nil {
			return nil, err
		}
		if u.ID == c.user.ID {
			return nil, errInvalid // that would be a way around the old password
		}
		// Without a password in the request, one is made up.
		var in struct{ Password string }
		if c.ContentLength != 0 {
			if err := c.read(&in); err != nil {
				return nil, err
			}
		}
		password := in.Password
		if password == "" {
			password = newPassword()
		} else if err := checkPassword(password); err != nil {
			return nil, err
		}
		if _, err := s.db.Exec(`INSERT INTO passwords (user_id, hash, temporary) VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET hash = excluded.hash, temporary = 1`, u.ID, s.hashNew(password)); err != nil {
			return nil, err
		}
		s.attempts.record(u.Login, true)
		return fields{"password": password}, s.logOut(u.ID, nil)
	})

	s.handle("DELETE /api/users/{id}", staff, func(c *call) (any, error) {
		u, err := s.managed(c)
		if err != nil {
			return nil, err
		}
		if u.ID == c.user.ID {
			return nil, errInvalid
		}
		// What happens to courses that have no other teacher.
		var in struct{ Courses map[string]string }
		if c.ContentLength != 0 {
			if err := c.read(&in); err != nil {
				return nil, err
			}
		}
		return ok, s.deleteUser(u, in.Courses)
	})
}

func checkRole(by *User, role *string, admin *bool) error {
	if *role == "" {
		*role = "student"
	}
	switch *role {
	case "admin":
		*admin = true
	case "teacher":
	case "student":
		*admin = false
	default:
		return errInvalid
	}
	// Teachers can make others teachers as well, but only administrators can undo that.
	if !staff(by) || (*admin && !by.Admin) {
		return errDenied
	}
	return nil
}

// leaveCourses is for somebody who gets another role or is deleted. The tasks
// they have given to a course go to another teacher there. For each course
// without another one, next has the teacher who gets it, or "delete". It
// returns the projects that are gone, for forget.
func leaveCourses(tx *sql.Tx, user string, next map[string]string) ([]string, error) {
	alone, err := strings1(tx, `SELECT id FROM courses c WHERE NOT EXISTS (SELECT 1 FROM course_teachers WHERE course_id = c.id AND user_id <> ?1)
		AND (EXISTS (SELECT 1 FROM course_teachers WHERE course_id = c.id AND user_id = ?1)
			OR EXISTS (SELECT 1 FROM task_courses tc JOIN tasks t ON t.id = tc.task_id WHERE tc.course_id = c.id AND t.owner_id = ?1))`, user)
	if err != nil {
		return nil, err
	}
	var gone []string
	for _, course := range alone {
		if next[course] == "delete" {
			dropped, err := dropCourse(tx, course)
			if err != nil {
				return nil, err
			}
			gone = append(gone, dropped...)
			continue
		}
		result, err := tx.Exec(`INSERT INTO course_teachers (course_id, user_id, substitute) SELECT ?, id, 0 FROM users WHERE id = ? AND id <> ? AND role = 'teacher'`, course, next[course], user)
		if err != nil {
			return nil, err
		}
		if count, _ := result.RowsAffected(); count == 0 {
			return nil, refuse(http.StatusConflict, "only-teacher")
		}
	}
	const alien = `(SELECT c.project_id FROM copies c JOIN tasks t ON t.id = c.task_id WHERE t.owner_id = ?1 AND c.user_id <> ?1)`
	for _, query := range []string{
		`UPDATE tasks SET owner_id = (SELECT ct.user_id FROM task_courses tc JOIN course_teachers ct ON ct.course_id = tc.course_id JOIN users u ON u.id = ct.user_id
			WHERE tc.task_id = tasks.id AND ct.user_id <> ?1 ORDER BY u.disabled, ct.substitute, u.name COLLATE NOCASE LIMIT 1)
			WHERE owner_id = ?1 AND id IN (SELECT task_id FROM task_courses)`,
		`UPDATE projects SET owner_id = (SELECT owner_id FROM tasks t WHERE projects.id IN (t.template_id, t.solution_id) AND t.owner_id <> ?1)
			WHERE owner_id = ?1 AND EXISTS (SELECT 1 FROM tasks t WHERE projects.id IN (t.template_id, t.solution_id) AND t.owner_id <> ?1)`,
		// Also the row that a solution has had as a project of its own.
		`UPDATE tasks SET owner_id = (SELECT owner_id FROM projects WHERE id = tasks.template_id) WHERE owner_id = ?1`,
		// Tasks that are in no course any more, from older versions: whoever has begun one keeps that.
		`UPDATE projects SET kind = 'private' WHERE id IN ` + alien,
		`DELETE FROM results WHERE project_id IN ` + alien,
		`DELETE FROM copies WHERE project_id IN ` + alien,
		`DELETE FROM course_members WHERE user_id = ?1`,
		`DELETE FROM course_teachers WHERE user_id = ?1`,
	} {
		if _, err := tx.Exec(query, user); err != nil {
			return nil, err
		}
	}
	_, err = tx.Exec(missingTasks)
	return gone, err
}

// deleteUser removes an account with its projects. See leaveCourses for next.
func (s *Server) deleteUser(u *User, next map[string]string) error {
	var gone []string
	err := s.inTx(func(tx *sql.Tx) error {
		var err error
		if gone, err = leaveCourses(tx, u.ID, next); err != nil {
			return err
		}
		// Teachers can have copies of their own tasks.
		if _, err := tx.Exec(`DELETE FROM copies WHERE user_id = ?`, u.ID); err != nil {
			return err
		}
		if _, err := tx.Exec(`DELETE FROM tasks WHERE owner_id = ?`, u.ID); err != nil {
			return err
		}
		projects, err := strings1(tx, `SELECT id FROM projects WHERE owner_id = ?`, u.ID)
		if err != nil {
			return err
		}
		gone = append(gone, projects...)
		if _, err := tx.Exec(`DELETE FROM projects WHERE owner_id = ?`, u.ID); err != nil {
			return err
		}
		if _, err := tx.Exec(`DELETE FROM placements WHERE user_id = ?`, u.ID); err != nil {
			return err
		}
		// Folders point to each other.
		if _, err := tx.Exec(`UPDATE folders SET parent_id = NULL WHERE user_id = ?`, u.ID); err != nil {
			return err
		}
		if _, err := tx.Exec(`DELETE FROM users WHERE id = ?`, u.ID); err != nil {
			return err
		}
		return keepAdmin(tx)
	})
	if err != nil {
		return err
	}
	return s.forget(gone)
}
