package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"
)

// Logging in with an account from elsewhere, always in addition to the
// passwords that Brownie keeps itself. The settings are in the table sign_ins,
// and identities says whose account somebody from there has here.
//
// IServ speaks OpenID Connect: the browser is sent to IServ and comes back with
// a code, for which this server gets to know who it is.
// https://doku.iserv.de/manage/system/sso/
//
// The other way is LDAP, see ldap.go.

const iservKind = "iserv"

type iservConfig struct {
	Address  string `json:"address"` // "https://mein-iserv.de"
	ClientID string `json:"clientId"`
	Secret   string `json:"secret"`
	// Names or ids of roles in IServ. Without any for students, everybody who is no teacher is one.
	Teachers []string `json:"teachers"`
	Students []string `json:"students"`
}

// visitor is what IServ or LDAP says about somebody.
type visitor struct {
	kind     string
	subjects []string // each of them is enough to know the person again
	login    string
	name     string
	role     string // what they become here, "" if nothing
	rawRoles string // for administrators, if no role fits
}

type signIns struct {
	mu sync.Mutex
	// Where IServ has what, as it says itself. Asked again now and then.
	endpoints *endpoints
	// Those who have come from elsewhere but may have an account here already, by a secret in their cookie.
	pending map[string]pendingVisitor
	// What went wrong last with each kind, for the administrators.
	problems map[string]problem
}

type problem struct {
	detail string
	time   int64
}

type pendingVisitor struct {
	visitor
	stay  bool
	until time.Time
}

// signInError is one that administrators get to see the details of.
type signInError struct {
	kind, code, detail string
}

func (e *signInError) Error() string { return e.code + ": " + e.detail }

func failed(code, detail string, args ...any) error {
	return &signInError{iservKind, code, fmt.Sprintf(detail, args...)}
}

// ---- OpenID Connect ----

type endpoints struct {
	address string
	until   time.Time

	Issuer      string   `json:"issuer"`
	Auth        string   `json:"authorization_endpoint"`
	Token       string   `json:"token_endpoint"`
	UserInfo    string   `json:"userinfo_endpoint"`
	AuthMethods []string `json:"token_endpoint_auth_methods_supported"`
}

// No redirects: they could take the secret elsewhere.
var iservClient = &http.Client{
	Timeout:       10 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

func askIServ(r *http.Request, into any) error {
	r.Header.Set("Accept", "application/json")
	response, err := iservClient.Do(r)
	if err != nil {
		return failed("iserv-unreachable", "%v", err)
	}
	defer response.Body.Close()
	data, err := io.ReadAll(io.LimitReader(response.Body, 1<<20))
	if err != nil {
		return failed("iserv-unreachable", "%v", err)
	}
	if response.StatusCode != http.StatusOK {
		return failed("signin-failed", "%s: %s %.300s", r.URL.Path, response.Status, data)
	}
	if err := json.Unmarshal(data, into); err != nil {
		return failed("signin-failed", "%s: %v", r.URL.Path, err)
	}
	return nil
}

// cleanAddress makes "https://mein-iserv.de" of what somebody has typed or
// copied. Without encryption, only this computer will do, for tests.
func cleanAddress(address string) (string, error) {
	address = strings.TrimSpace(address)
	if !strings.Contains(address, "://") {
		address = "https://" + address
	}
	u, err := url.Parse(address)
	if err != nil || u.Host == "" || u.User != nil {
		return "", refuse(http.StatusBadRequest, "iserv-address")
	}
	local := u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1"
	if u.Scheme != "https" && (u.Scheme != "http" || !local) {
		return "", refuse(http.StatusBadRequest, "iserv-address")
	}
	return u.Scheme + "://" + strings.ToLower(u.Host), nil
}

func discover(ctx context.Context, address string) (*endpoints, error) {
	r, err := http.NewRequestWithContext(ctx, http.MethodGet, address+"/.well-known/openid-configuration", nil)
	if err != nil {
		return nil, err
	}
	e := &endpoints{address: address, until: time.Now().Add(time.Hour)}
	if err := askIServ(r, e); err != nil {
		var known *signInError
		if errors.As(err, &known) {
			known.code = "iserv-unreachable" // whatever answers there, it is no IServ
		}
		return nil, err
	}
	scheme, _, _ := strings.Cut(address, "://")
	for _, endpoint := range []string{e.Auth, e.Token, e.UserInfo} {
		if u, err := url.Parse(endpoint); err != nil || u.Host == "" || (u.Scheme != "https" && u.Scheme != scheme) {
			return nil, failed("iserv-unreachable", "unusable endpoint %q", endpoint)
		}
	}
	return e, nil
}

func (s *Server) endpointsOf(ctx context.Context, address string) (*endpoints, error) {
	s.signIns.mu.Lock()
	e := s.signIns.endpoints
	s.signIns.mu.Unlock()
	if e != nil && e.address == address && time.Now().Before(e.until) {
		return e, nil
	}
	e, err := discover(ctx, address)
	if err == nil {
		s.signIns.mu.Lock()
		s.signIns.endpoints = e
		s.signIns.mu.Unlock()
	}
	return e, err
}

type audience []string

func (a *audience) UnmarshalJSON(data []byte) error {
	var one string
	if json.Unmarshal(data, &one) == nil {
		*a = audience{one}
		return nil
	}
	return json.Unmarshal(data, (*[]string)(a))
}

// fetchPerson trades the code that the browser has brought for who it is.
func (s *Server) fetchPerson(ctx context.Context, config *iservConfig, code, verifier, nonce, redirect string) (*visitor, error) {
	e, err := s.endpointsOf(ctx, config.Address)
	if err != nil {
		return nil, err
	}
	form := url.Values{"grant_type": {"authorization_code"}, "code": {code}, "redirect_uri": {redirect}, "code_verifier": {verifier}}
	basic := len(e.AuthMethods) == 0 || slices.Contains(e.AuthMethods, "client_secret_basic")
	if !basic {
		form.Set("client_id", config.ClientID)
		form.Set("client_secret", config.Secret)
	}
	r, err := http.NewRequestWithContext(ctx, http.MethodPost, e.Token, strings.NewReader(form.Encode()))
	if err != nil {
		return nil, err
	}
	r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	if basic {
		r.SetBasicAuth(url.QueryEscape(config.ClientID), url.QueryEscape(config.Secret))
	}
	var tokens struct {
		Access string `json:"access_token"`
		ID     string `json:"id_token"`
	}
	if err := askIServ(r, &tokens); err != nil {
		return nil, err
	}

	// It comes from IServ itself over an encrypted connection, so its signature
	// need not be checked (OpenID Connect Core, 3.1.3.7).
	var id struct {
		Issuer   string   `json:"iss"`
		Subject  string   `json:"sub"`
		Audience audience `json:"aud"`
		Expires  float64  `json:"exp"`
		Nonce    string   `json:"nonce"`
	}
	parts := strings.Split(tokens.ID, ".")
	if len(parts) != 3 {
		return nil, failed("signin-failed", "no ID token. Is the scope OpenID allowed?")
	}
	data, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err == nil {
		err = json.Unmarshal(data, &id)
	}
	if err != nil {
		return nil, failed("signin-failed", "ID token: %v", err)
	}
	if id.Subject == "" || id.Issuer != e.Issuer || !slices.Contains(id.Audience, config.ClientID) || id.Nonce != nonce || float64(time.Now().Add(-time.Minute).Unix()) > id.Expires {
		return nil, failed("signin-failed", "the ID token is not for this login (issuer %q, audience %q)", id.Issuer, id.Audience)
	}

	if r, err = http.NewRequestWithContext(ctx, http.MethodGet, e.UserInfo, nil); err != nil {
		return nil, err
	}
	r.Header.Set("Authorization", "Bearer "+tokens.Access)
	var info struct {
		Subject string          `json:"sub"`
		Login   string          `json:"preferred_username"`
		Name    string          `json:"name"`
		UUID    string          `json:"uuid"`
		Roles   json.RawMessage `json:"iserv:roles"`
		// Its name in older versions.
		OldRoles json.RawMessage `json:"roles"`
	}
	if err := askIServ(r, &info); err != nil {
		return nil, err
	}
	if info.Subject != id.Subject {
		return nil, failed("signin-failed", "the user info is about somebody else")
	}
	p := &visitor{kind: iservKind, login: info.Login, name: info.Name}
	// The UUID stays the same when Brownie is registered anew in IServ. It is
	// only there if its scope is allowed.
	if info.UUID != "" {
		p.subjects = append(p.subjects, "uuid:"+strings.ToLower(info.UUID))
	}
	p.subjects = append(p.subjects, "sub:"+id.Issuer+"#"+id.Subject)
	if p.name == "" {
		p.name = p.login
	}
	if p.name == "" {
		return nil, failed("signin-failed", "no name. Is the scope Profil allowed?")
	}
	roles := info.Roles
	if len(roles) == 0 {
		roles = info.OldRoles
	}
	p.rawRoles = string(roles)
	var list []struct{ ID, DisplayName string }
	_ = json.Unmarshal(roles, &list) // if it is something else, p has no role, and administrators see rawRoles
	var names []string
	for _, role := range list {
		names = append(names, role.ID, role.DisplayName)
	}
	p.role = roleOf(names, config.Teachers, config.Students)
	return p, nil
}

// roleOf says what somebody with these roles becomes here, "" if nothing.
func roleOf(roles, teachers, students []string) string {
	is := func(names []string) bool {
		return slices.ContainsFunc(roles, func(role string) bool {
			return slices.ContainsFunc(names, func(name string) bool { return strings.EqualFold(name, role) })
		})
	}
	switch {
	case is(teachers):
		return "teacher"
	case is(students), len(students) == 0 && len(roles) > 0:
		return "student"
	}
	return ""
}

// ---- accounts ----

// identified returns whose account it is, "" if there is none.
func identified(q querier, p *visitor) (string, error) {
	for _, subject := range p.subjects {
		var user string
		err := q.QueryRow(`SELECT user_id FROM identities WHERE kind = ? AND subject = ?`, p.kind, subject).Scan(&user)
		if !errors.Is(err, sql.ErrNoRows) {
			return user, err
		}
	}
	return "", nil
}

// connect remembers that the account is that of the person. Both have only one.
// It also takes over the name and the login, which may have changed there. The
// login stays if somebody else here has the new one.
func connect(tx *sql.Tx, p *visitor, user string) error {
	if owner, err := identified(tx, p); err != nil {
		return err
	} else if owner != "" && owner != user {
		return refuse(http.StatusConflict, "signin-other-account")
	} else if owner == "" {
		if other, err := has(tx, `SELECT 1 FROM identities WHERE kind = ? AND user_id = ?`, p.kind, user); err != nil {
			return err
		} else if other {
			return refuse(http.StatusConflict, "signin-other-person")
		}
	}
	for _, subject := range p.subjects {
		if _, err := tx.Exec(`INSERT OR IGNORE INTO identities (kind, subject, user_id) VALUES (?, ?, ?)`, p.kind, subject, user); err != nil {
			return err
		}
	}
	if name, err := cleanName(p.name); err == nil && p.name != p.login { // else there is none, only the login in its place
		if _, err := tx.Exec(`UPDATE users SET name = ? WHERE id = ?`, name, user); err != nil {
			return err
		}
	}
	if login, err := cleanLogin(p.login); err == nil {
		if taken, err := loginTaken(tx, login, user); err != nil {
			return err
		} else if !taken {
			if _, err := tx.Exec(`UPDATE users SET login = ? WHERE id = ?`, login, user); err != nil {
				return err
			}
		}
	}
	return nil
}

// accountFor makes an account for somebody from elsewhere, without a password.
func accountFor(tx *sql.Tx, p *visitor) (string, error) {
	// Meanwhile there may be one, by a second click.
	if user, err := identified(tx, p); err != nil || user != "" {
		return user, err
	}
	if p.role == "" {
		return "", &signInError{p.kind, "signin-role", fmt.Sprintf("none of the roles fits: %.300s", p.rawRoles)}
	}
	name, err := cleanName(p.name)
	if err != nil {
		return "", err
	}
	login, err := cleanLogin(p.login)
	if err != nil {
		login = suggestLogin(name)
	}
	if login, err = freeLogin(tx, login); err != nil {
		return "", err
	}
	u, err := addUser(tx, &newUser{Name: name, Login: login, Role: p.role}, "", false)
	if err != nil {
		return "", err
	}
	return u.ID, connect(tx, p, u.ID)
}

// arrive finds or makes the account of somebody from elsewhere. If there is one
// that could be theirs, it is up to them, and there is no user yet.
func (s *Server) arrive(p *visitor) (user string, pending bool, err error) {
	err = s.inTx(func(tx *sql.Tx) (err error) {
		if user, err = identified(tx, p); err != nil {
			return err
		}
		if user != "" {
			return connect(tx, p, user) // there may be more subjects now
		}
		// Is there an account that could be theirs? Only its password can tell:
		// anybody may have chosen the name.
		login, _ := cleanLogin(p.login)
		name, _ := cleanName(p.name)
		if pending, err = has(tx, `SELECT 1 FROM users u JOIN passwords p ON p.user_id = u.id WHERE (u.login = ? OR u.name = ? COLLATE NOCASE)
			AND NOT EXISTS (SELECT 1 FROM identities i WHERE i.user_id = u.id AND i.kind = ?)`, login, name, p.kind); err != nil || pending {
			return err
		}
		user, err = accountFor(tx, p)
		return err
	})
	return user, pending, err
}

// enter starts the session of somebody who has come from elsewhere.
func (s *Server) enter(c *call, id string, stay bool) error {
	u, err := s.user(id)
	if err != nil {
		return err
	}
	if u.Disabled {
		return refuse(http.StatusForbidden, "signin-disabled")
	}
	return s.startSession(c, id, stay)
}

// iserv returns the settings, or nil if there are none.
func (s *Server) iserv() (config *iservConfig, active bool, err error) {
	config = new(iservConfig)
	known, active, err := s.signIn(iservKind, config)
	if !known {
		config = nil
	}
	return config, active, err
}

func (s *Server) activeIServ() (*iservConfig, error) {
	config, active, err := s.iserv()
	if err == nil && !active {
		err = refuse(http.StatusNotFound, "signin-off")
	}
	return config, err
}

// ---- requests ----

func admins(u *User) bool { return u != nil && u.Admin }

const (
	flowCookie    = "brownie-signin"  // from sending the browser to IServ until it is back
	pendingCookie = "brownie-pending" // see signIns.pending
	flowTime      = 10 * time.Minute
)

func setShortCookie(w http.ResponseWriter, r *http.Request, name, value string) {
	cookie := &http.Cookie{Name: name, Value: value, Path: "/api/signin", MaxAge: int(flowTime / time.Second), HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: isSecure(r)}
	if value == "" {
		cookie.MaxAge = -1
	}
	http.SetCookie(w, cookie)
}

// callbackOf is where IServ sends the browser back to. It has to be known there.
func callbackOf(r *http.Request) string {
	scheme := "http"
	if isSecure(r) {
		scheme = "https"
	}
	return scheme + "://" + r.Host + "/api/signin/iserv/callback"
}

func (s *Server) noteProblem(err error) (code string) {
	var known *apiError
	var detailed *signInError
	switch {
	case errors.As(err, &known):
		return known.code
	case errors.As(err, &detailed):
		log.Printf("login with %s: %v", detailed.kind, err)
		s.signIns.setProblem(detailed.kind, problem{detailed.detail, now()})
		return detailed.code
	}
	log.Printf("error: %v", err)
	return "internal"
}

// explained makes an answer for the web app of an error from here.
func (s *Server) explained(err error) error {
	var detailed *signInError
	if errors.As(err, &detailed) {
		return refuse(http.StatusBadGateway, s.noteProblem(err))
	}
	return err
}

// page is for addresses that the browser itself opens, not the web app. It
// goes on in the app, where problems are explained.
func (s *Server) page(pattern string, run func(c *call) (next string, err error)) {
	s.mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Referrer-Policy", "no-referrer")
		next := ""
		user, err := s.userOf(r)
		if err == nil {
			next, err = run(&call{r, w, user})
		}
		if err != nil {
			next = "/#/login?problem=" + url.QueryEscape(s.noteProblem(err))
		}
		http.Redirect(w, r, next, http.StatusFound)
	})
}

func (s *Server) signInRoutes() {
	// ?stay=1: stay logged in, ?connect=1: with the account of who is logged in.
	s.page("GET /api/signin/iserv", func(c *call) (string, error) {
		config, err := s.activeIServ()
		if err != nil {
			return "", err
		}
		e, err := s.endpointsOf(c.Context(), config.Address)
		if err != nil {
			return "", err
		}
		target, err := url.Parse(e.Auth)
		if err != nil {
			return "", err
		}
		query := c.URL.Query()
		mode := "login"
		if query.Get("connect") != "" {
			mode = "connect"
		} else if query.Get("stay") != "" {
			mode = "stay"
		}
		state, nonce, verifier := rand.Text(), rand.Text(), rand.Text()+rand.Text()
		setShortCookie(c.w, c.Request, flowCookie, strings.Join([]string{state, nonce, verifier, mode}, "."))
		challenge := sha256.Sum256([]byte(verifier))
		q := target.Query()
		for name, value := range map[string]string{
			"response_type": "code", "client_id": config.ClientID, "redirect_uri": callbackOf(c.Request), "scope": "openid profile iserv:roles iserv:uuid",
			"state": state, "nonce": nonce, "code_challenge": base64.RawURLEncoding.EncodeToString(challenge[:]), "code_challenge_method": "S256",
		} {
			q.Set(name, value)
		}
		target.RawQuery = q.Encode()
		return target.String(), nil
	})

	s.page("GET /api/signin/iserv/callback", func(c *call) (string, error) {
		config, err := s.activeIServ()
		if err != nil {
			return "", err
		}
		cookie, err := c.Cookie(flowCookie)
		if err != nil {
			return "", refuse(http.StatusBadRequest, "signin-expired")
		}
		setShortCookie(c.w, c.Request, flowCookie, "")
		flow := strings.Split(cookie.Value, ".")
		query := c.URL.Query()
		if len(flow) != 4 || flow[0] == "" || query.Get("state") != flow[0] {
			return "", refuse(http.StatusBadRequest, "signin-expired")
		}
		nonce, verifier, mode := flow[1], flow[2], flow[3]
		if problem := query.Get("error"); problem != "" {
			code := "signin-failed"
			if problem == "access_denied" {
				code = "signin-denied"
			}
			return "", failed(code, "%.100s: %.300s", problem, query.Get("error_description"))
		}
		p, err := s.fetchPerson(c.Context(), config, query.Get("code"), verifier, nonce, callbackOf(c.Request))
		if err != nil {
			return "", err
		}
		if mode == "connect" {
			if c.user == nil || c.user.Temporary {
				return "", errLogin
			}
			return "/#/", s.inTx(func(tx *sql.Tx) error { return connect(tx, p, c.user.ID) })
		}
		stay := mode == "stay"
		user, pending, err := s.arrive(p)
		if err != nil {
			return "", err
		}
		if pending {
			setShortCookie(c.w, c.Request, pendingCookie, s.signIns.wait(*p, stay))
			return "/#/connect", nil
		}
		return "/#/login", s.enter(c, user, stay)
	})

	s.handle("GET /api/signin/pending", anyone, func(c *call) (any, error) {
		p, _, err := s.signIns.waiting(c)
		if err != nil {
			return nil, err
		}
		return fields{"kind": p.kind, "name": p.name, "login": p.login}, nil
	})

	// With the login and password of an account that is there already, or
	// without, for a new one.
	s.handle("POST /api/signin/pending", anyone, func(c *call) (any, error) {
		var in struct{ Login, Password string }
		if err := c.read(&in); err != nil {
			return nil, err
		}
		p, done, err := s.signIns.waiting(c)
		if err != nil {
			return nil, err
		}
		var user string
		if in.Login != "" {
			if user, err = s.checkLogin(in.Login, in.Password); err != nil {
				return nil, err
			}
			err = s.inTx(func(tx *sql.Tx) error { return connect(tx, &p.visitor, user) })
		} else {
			err = s.inTx(func(tx *sql.Tx) (err error) {
				user, err = accountFor(tx, &p.visitor)
				return err
			})
		}
		if err != nil {
			return nil, s.explained(err)
		}
		done()
		return ok, s.enter(c, user, p.stay)
	})

	// The account keeps its password, if it has one. ?kind says what to separate it from.
	s.handle("DELETE /api/users/{id}/identities", staff, func(c *call) (any, error) {
		u, err := s.managed(c)
		if err != nil {
			return nil, err
		}
		if _, err := s.db.Exec(`DELETE FROM identities WHERE user_id = ? AND kind = ?`, u.ID, c.URL.Query().Get("kind")); err != nil {
			return nil, err
		}
		return ok, s.logOut(u.ID, tokenOf(c.Request))
	})

	s.handle("GET /api/settings/iserv", admins, func(c *call) (any, error) {
		config, active, err := s.iserv()
		if err != nil {
			return nil, err
		}
		if config == nil {
			// What the roles are called unless the school has changed it.
			config = &iservConfig{Teachers: []string{"Lehrer", "ROLE_TEACHER"}, Students: []string{"Schüler", "ROLE_STUDENT"}}
		}
		last := s.signIns.lastProblem(iservKind)
		// The secret itself is never shown again.
		return fields{"active": active, "address": config.Address, "clientId": config.ClientID, "hasSecret": config.Secret != "",
			"teachers": config.Teachers, "students": config.Students, "callback": callbackOf(c.Request),
			"problem": last.detail, "problemTime": last.time}, nil
	})

	s.handle("PUT /api/settings/iserv", admins, func(c *call) (any, error) {
		var in struct {
			iservConfig
			Active bool `json:"active"`
		}
		if err := c.read(&in); err != nil {
			return nil, err
		}
		old, _, err := s.iserv()
		if err != nil {
			return nil, err
		}
		if in.Address, err = cleanAddress(in.Address); err != nil {
			return nil, err
		}
		in.ClientID, in.Secret = strings.TrimSpace(in.ClientID), strings.TrimSpace(in.Secret)
		in.Teachers, in.Students = cleanRoles(in.Teachers), cleanRoles(in.Students)
		if in.Secret == "" && old != nil && old.Address == in.Address {
			in.Secret = old.Secret // but another server doesn't get it
		}
		if in.ClientID == "" || in.Secret == "" {
			return nil, refuse(http.StatusBadRequest, "iserv-secret")
		}
		if in.Active {
			e, err := discover(c.Context(), in.Address)
			if err != nil {
				return nil, s.explained(err)
			}
			s.signIns.mu.Lock()
			s.signIns.endpoints = e
			s.signIns.mu.Unlock()
		}
		return ok, s.saveSignIn(iservKind, in.Active, in.iservConfig)
	})
}

// signIn reads the settings of a kind into config. known: there are some.
func (s *Server) signIn(kind string, config any) (known, active bool, err error) {
	var text string
	err = s.db.QueryRow(`SELECT active, config FROM sign_ins WHERE kind = ?`, kind).Scan(&active, &text)
	if errors.Is(err, sql.ErrNoRows) {
		return false, false, nil
	} else if err != nil {
		return false, false, err
	}
	return true, active, json.Unmarshal([]byte(text), config)
}

func (s *Server) saveSignIn(kind string, active bool, config any) error {
	text, err := json.Marshal(config)
	if err != nil {
		return err
	}
	if _, err := s.db.Exec(`INSERT INTO sign_ins (kind, active, config) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET active = excluded.active, config = excluded.config`, kind, active, string(text)); err != nil {
		return err
	}
	s.signIns.setProblem(kind, problem{})
	return nil
}

func (w *signIns) setProblem(kind string, p problem) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.problems == nil {
		w.problems = map[string]problem{}
	}
	w.problems[kind] = p
}

func (w *signIns) lastProblem(kind string) problem {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.problems[kind]
}

func cleanRoles(roles []string) []string {
	cleaned := []string{}
	for _, role := range roles {
		if role = strings.TrimSpace(role); role != "" {
			cleaned = append(cleaned, role)
		}
	}
	return cleaned
}

// wait keeps who has come from elsewhere until they have said which account is theirs.
func (w *signIns) wait(p visitor, stay bool) string {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.pending == nil {
		w.pending = map[string]pendingVisitor{}
	}
	for token, other := range w.pending {
		if time.Now().After(other.until) {
			delete(w.pending, token)
		}
	}
	token := rand.Text()
	w.pending[token] = pendingVisitor{p, stay, time.Now().Add(flowTime)}
	return token
}

func (w *signIns) waiting(c *call) (p pendingVisitor, done func(), err error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	cookie, err := c.Cookie(pendingCookie)
	if err == nil {
		p = w.pending[cookie.Value]
	}
	if err != nil || time.Now().After(p.until) {
		return p, nil, refuse(http.StatusNotFound, "signin-expired")
	}
	return p, func() {
		w.mu.Lock()
		defer w.mu.Unlock()
		delete(w.pending, cookie.Value)
		setShortCookie(c.w, c.Request, pendingCookie, "")
	}, nil
}
