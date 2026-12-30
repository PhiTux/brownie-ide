package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// Server is Brownie with accounts. Without a data directory there is only the
// web app, and all projects stay in the browser.
type Server struct {
	db       *sql.DB
	dir      string
	hashing  chan struct{} // limits the memory that password hashes take
	attempts attempts
	guesses  guesses
	signIns  signIns
	setup    string // code for the first account, empty once there is one
	rooms    *rooms
	live     *live
	repos    repoLocks
	runs     testRuns
	files    taskFiles
	mux      *http.ServeMux
	stop     context.CancelFunc
	done     sync.WaitGroup
}

func newServer(dir string) (*Server, error) {
	db, err := openDB(dir)
	if err != nil {
		return nil, err
	}
	s := &Server{db: db, dir: dir, hashing: make(chan struct{}, 2), mux: http.NewServeMux()}
	var users int
	if err := db.QueryRow(`SELECT count(*) FROM users`).Scan(&users); err != nil {
		return nil, err
	}
	if users == 0 {
		s.setup = newID()[:10]
	}
	s.live = newLive()
	s.rooms = newRooms(s)
	s.accountRoutes()
	s.signInRoutes()
	s.ldapRoutes()
	s.projectRoutes()
	s.courseRoutes()
	s.taskRoutes()
	s.taskFileRoutes()
	s.testRoutes()
	s.shareRoutes()
	s.mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) { writeError(w, errNotFound) })

	ctx, stop := context.WithCancel(context.Background())
	s.stop = stop
	s.done.Go(func() { s.saveRegularly(ctx) })
	s.done.Go(func() { every(ctx, 10*time.Second, s.endWorkingTimes) })
	s.done.Go(func() { every(ctx, time.Hour, s.removeUnusedFiles) })
	return s, nil
}

func (s *Server) close(ctx context.Context) {
	s.stop()
	s.done.Wait()
	s.rooms.shutdown(ctx)
	_ = s.db.Close()
}

// with adds the calls of the web app to the files it consists of. Browsers may
// only make them from the app itself, not from other sites.
func (s *Server) with(site http.Handler) http.Handler {
	calls := http.NewCrossOriginProtection().Handler(s.mux)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			calls.ServeHTTP(w, r)
		} else {
			site.ServeHTTP(w, r)
		}
	})
}

func (s *Server) path(parts ...string) string {
	return filepath.Join(append([]string{s.dir}, parts...)...)
}

// apiError is an answer that the web app explains to the user by its code.
type apiError struct {
	status int
	code   string
}

func (e *apiError) Error() string { return e.code }

func refuse(status int, code string) error { return &apiError{status, code} }

var (
	errNotFound = refuse(http.StatusNotFound, "not-found")
	errDenied   = refuse(http.StatusForbidden, "denied")
	errInvalid  = refuse(http.StatusBadRequest, "invalid")
	errLogin    = refuse(http.StatusUnauthorized, "login")
)

func writeError(w http.ResponseWriter, err error) {
	var known *apiError
	switch {
	case errors.As(err, &known):
	case errors.Is(err, sql.ErrNoRows):
		known = &apiError{http.StatusNotFound, "not-found"}
	default:
		log.Printf("error: %v", err)
		known = &apiError{http.StatusInternalServerError, "internal"}
	}
	writeJSON(w, known.status, map[string]string{"error": known.code})
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	h := w.Header()
	h.Set("Content-Type", "application/json")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

type call struct {
	*http.Request
	w    http.ResponseWriter
	user *User
}

// read decodes the JSON the request came with.
func (c *call) read(into any) error {
	decoder := json.NewDecoder(http.MaxBytesReader(c.w, c.Body, 4<<20))
	if err := decoder.Decode(into); err != nil {
		return errInvalid
	}
	return nil
}

func (c *call) readBytes(limit int64) ([]byte, error) {
	data, err := io.ReadAll(http.MaxBytesReader(c.w, c.Body, limit))
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		return nil, refuse(http.StatusRequestEntityTooLarge, "too-large")
	}
	return data, err
}

type who func(u *User) bool

func anyone(u *User) bool   { return true } // even without an account
func loggedIn(u *User) bool { return u != nil }
func teachers(u *User) bool { return u != nil && u.Role == "teacher" }
func staff(u *User) bool    { return u != nil && (u.Role == "teacher" || u.Admin) }

// handle registers a call of the web app. What run returns is sent as JSON,
// unless that is nil.
func (s *Server) handle(pattern string, allowed who, run func(c *call) (any, error)) {
	s.mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
		user, err := s.userOf(r)
		if err == nil && !allowed(user) {
			err = errDenied
			if user == nil {
				err = errLogin
			}
		}
		// Whoever got a password from somebody else sets an own one first.
		if err == nil && user != nil && user.Temporary && pattern != "GET /api/me" && pattern != "POST /api/password" && pattern != "POST /api/logout" {
			err = refuse(http.StatusForbidden, "change-password")
		}
		var result any
		if err == nil {
			result, err = run(&call{r, w, user})
		}
		if err != nil {
			writeError(w, err)
		} else if result != nil {
			writeJSON(w, http.StatusOK, result)
		}
	})
}

type fields = map[string]any

var ok = fields{"ok": true}

func isSecure(r *http.Request) bool {
	return r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
}

// every calls run again and again until the context ends.
func every(ctx context.Context, interval time.Duration, run func()) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			run()
		}
	}
}
