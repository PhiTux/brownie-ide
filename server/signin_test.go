package main

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

// fakeIServ answers as IServ is documented to, and logs in whoever is set.
type fakeIServ struct {
	*httptest.Server
	person                  fields // what userinfo has
	nonce, challenge, scope string
	change                  func(claims fields) // of the ID token
	refuse                  bool
}

func newFakeIServ(t *testing.T) *fakeIServ {
	f := &fakeIServ{}
	mux := http.NewServeMux()
	f.Server = httptest.NewServer(mux)
	t.Cleanup(f.Close)
	mux.HandleFunc("GET /.well-known/openid-configuration", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, fields{"issuer": f.URL, "authorization_endpoint": f.URL + "/iserv/auth/auth", "token_endpoint": f.URL + "/iserv/auth/public/token", "userinfo_endpoint": f.URL + "/iserv/auth/userinfo"})
	})
	mux.HandleFunc("GET /iserv/auth/auth", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		f.nonce, f.challenge, f.scope = q.Get("nonce"), q.Get("code_challenge"), q.Get("scope")
		answer := url.Values{"state": {q.Get("state")}, "code": {"der-code"}}
		if f.refuse {
			answer = url.Values{"state": {q.Get("state")}, "error": {"access_denied"}}
		}
		http.Redirect(w, r, q.Get("redirect_uri")+"?"+answer.Encode(), http.StatusFound)
	})
	mux.HandleFunc("POST /iserv/auth/public/token", func(w http.ResponseWriter, r *http.Request) {
		id, secret, _ := r.BasicAuth()
		sum := sha256.Sum256([]byte(r.FormValue("code_verifier")))
		if id != "brownie" || secret != "geheim" || r.FormValue("code") != "der-code" || base64.RawURLEncoding.EncodeToString(sum[:]) != f.challenge {
			writeJSON(w, 401, fields{"error": "invalid_client"})
			return
		}
		claims := fields{"iss": f.URL, "aud": "brownie", "sub": f.person["sub"], "nonce": f.nonce, "exp": time.Now().Add(time.Hour).Unix()}
		if f.change != nil {
			f.change(claims)
		}
		body, _ := json.Marshal(claims)
		writeJSON(w, 200, fields{"access_token": "zugang", "id_token": "e30." + base64.RawURLEncoding.EncodeToString(body) + ".x"})
	})
	mux.HandleFunc("GET /iserv/auth/userinfo", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer zugang" {
			writeJSON(w, 401, fields{})
			return
		}
		writeJSON(w, 200, f.person)
	})
	return f
}

func iservPerson(sub, login, name, role string) fields {
	return fields{"sub": sub, "uuid": "UUID-" + sub, "preferred_username": login, "name": name, "iserv:roles": []any{fields{"uuid": "r", "id": role, "displayName": "?"}}}
}

// visit opens an address and returns where the app goes on.
func (b *browser) visit(path string) string {
	b.t.Helper()
	response, err := b.http.Get(b.base + path)
	if err != nil {
		b.t.Fatal(err)
	}
	response.Body.Close()
	return strings.TrimPrefix(response.Request.URL.String(), b.base)
}

func (b *browser) me() map[string]any {
	b.t.Helper()
	user, _ := b.do("GET", "/api/me", nil).(map[string]any)["user"].(map[string]any)
	return user
}

func TestIServ(t *testing.T) {
	s := newSchool(t)
	f := newFakeIServ(t)
	admin := s.admin()
	const start, settings = "/api/signin/iserv", "/api/settings/iserv"
	expect := func(got, want string) {
		t.Helper()
		if got != want {
			t.Fatalf("%q instead of %q", got, want)
		}
	}
	goes := func(b *browser, path, want string) {
		t.Helper()
		expect(b.visit(path), want)
	}
	guest := s.browser()
	goes(guest, start, "/#/login?problem=signin-off")

	// Only administrators set it up, and the secret does not come back.
	teacher, _ := s.person(admin, "Tom Test", "teacher")
	teacher.refused("denied", "GET", settings, nil)
	config := fields{"active": true, "address": f.URL + "/iserv/", "clientId": "brownie", "secret": "falsch", "teachers": []string{"Lehrer", "role_teacher"}, "students": []string{" ROLE_STUDENT ", ""}}
	teacher.refused("denied", "PUT", settings, config)
	config["address"] = "http://mein-iserv.de"
	admin.refused("iserv-address", "PUT", settings, config)
	config["address"] = s.url // no IServ
	admin.refused("iserv-unreachable", "PUT", settings, config)
	config["address"] = f.URL + "/iserv/"
	admin.do("PUT", settings, config)
	f.person = iservPerson("1", "mira.muster", "Mira Muster", "ROLE_STUDENT")
	goes(guest, start, "/#/login?problem=signin-failed")
	if got := admin.do("GET", settings, nil).(map[string]any); !strings.Contains(got["problem"].(string), "invalid_client") || got["secret"] != nil || got["hasSecret"] != true || got["callback"] != s.url+start+"/callback" {
		t.Fatal(got)
	}
	config["secret"] = "geheim"
	admin.do("PUT", settings, config)
	config["secret"] = ""
	admin.do("PUT", settings, config) // keeps it
	config["address"] = strings.Replace(f.URL, "127.0.0.1", "localhost", 1)
	admin.refused("iserv-secret", "PUT", settings, config)

	// The first time makes an account, the next time it is the same.
	student := s.browser()
	goes(student, start+"?stay=1", "/#/login")
	expect(f.scope, "openid profile iserv:roles iserv:uuid")
	mira := student.me()
	if mira["login"] != "mira.muster" || mira["role"] != "student" || mira["hasPassword"] != false || mira["external"].([]any)[0] != "iserv" {
		t.Fatal(mira)
	}
	student.refused("not-found", "POST", "/api/password", fields{"old": "", "new": secret})
	guest.refused("login-wrong", "POST", "/api/login", fields{"login": "mira.muster", "password": ""})
	// Registered anew in IServ, only the UUID is the same.
	f.person["sub"] = "anders"
	again := s.browser()
	goes(again, start, "/#/login")
	expect(again.me()["id"].(string), mira["id"].(string))
	// A new name in IServ is taken over, and the login unless somebody has it.
	f.person = iservPerson("1", "mira.neu", "Mira  Neu", "ROLE_STUDENT")
	goes(again, start, "/#/login")
	expect(again.me()["id"].(string), mira["id"].(string))
	expect(again.me()["name"].(string), "Mira Neu")
	expect(again.me()["login"].(string), "mira.neu")
	f.person["preferred_username"] = "tom.test"
	goes(again, start, "/#/login")
	expect(again.me()["login"].(string), "mira.neu")
	f.person["name"] = "" // not allowed any more
	goes(again, start, "/#/login")
	expect(again.me()["name"].(string), "Mira Neu")

	f.person = iservPerson("2", "lena.lehr", "Lena Lehr", "ROLE_TEACHER")
	lena := s.browser()
	goes(lena, start, "/#/login")
	expect(lena.me()["role"].(string), "teacher")
	f.person = iservPerson("3", "eltern", "Eva Eltern", "ROLE_PARENT")
	goes(guest, start, "/#/login?problem=signin-role")

	// The name of an account is no proof that it is one's own.
	f.person = iservPerson("4", "tom.test", "Tom Test", "ROLE_TEACHER")
	tom := s.browser()
	goes(tom, start, "/#/connect")
	if tom.me() != nil {
		t.Fatal("logged in without the password")
	}
	guest.refused("signin-expired", "GET", "/api/signin/pending", nil)
	expect(tom.do("GET", "/api/signin/pending", nil).(map[string]any)["login"].(string), "tom.test")
	tom.refused("login-wrong", "POST", "/api/signin/pending", fields{"login": "tom.test", "password": "falsch"})
	tom.do("POST", "/api/signin/pending", fields{"login": "tom.test", "password": secret})
	expect(tom.me()["id"].(string), teacher.me()["id"].(string))
	tom.refused("signin-expired", "GET", "/api/signin/pending", nil)
	goes(guest, start, "/#/login")
	expect(guest.me()["id"].(string), teacher.me()["id"].(string))
	// Another one of that name: his is taken, so there is nothing to ask.
	f.person = iservPerson("5", "tom.test", "Tom Test", "ROLE_STUDENT")
	other := s.browser()
	goes(other, start, "/#/login")
	expect(other.me()["login"].(string), "tom.test2")

	// Not mine, make a new one.
	s.person(admin, "Ben Beispiel", "student")
	f.person = iservPerson("6", "ben.beispiel", "Ben Beispiel", "ROLE_STUDENT")
	ben := s.browser()
	goes(ben, start, "/#/connect")
	ben.do("POST", "/api/signin/pending", fields{})
	expect(ben.me()["login"].(string), "ben.beispiel2")

	// From the menu, for who is logged in.
	goes(admin, start+"?connect=1", "/#/login?problem=signin-other-account")
	f.person = iservPerson("7", "lea", "Lea Lehrkraft", "ROLE_PARENT")
	goes(admin, start+"?connect=1", "/#/")
	f.person = iservPerson("8", "x", "X Y", "ROLE_PARENT")
	goes(admin, start+"?connect=1", "/#/login?problem=signin-other-person")

	// An administrator with a password has to stay, in case IServ doesn't work.
	lenaID := lena.me()["id"].(string)
	admin.do("PATCH", "/api/users/"+lenaID, fields{"admin": true})
	lena.refused("last-admin", "PATCH", "/api/users/"+admin.me()["id"].(string), fields{"admin": false})

	// Whose account is locked does not get in, nor with a new one.
	admin.do("PATCH", "/api/users/"+mira["id"].(string), fields{"disabled": true})
	f.person = iservPerson("1", "mira.muster", "Mira Muster", "ROLE_STUDENT")
	goes(s.browser(), start, "/#/login?problem=signin-disabled")

	// Separated from IServ, the password still holds.
	admin.do("DELETE", "/api/users/"+teacher.me()["id"].(string)+"/identities?kind=iserv", nil)
	teacher.refused("login", "GET", "/api/users", nil)
	teacher.do("POST", "/api/login", fields{"login": "tom.test", "password": secret})
	if external := teacher.me()["external"].([]any); len(external) != 0 {
		t.Fatal(external)
	}

	// Answers that are not for this login.
	f.person = iservPerson("2", "lena.lehr", "Lena Lehr", "ROLE_TEACHER")
	for name, value := range map[string]any{"nonce": "x", "aud": []string{"andere"}, "iss": "https://anderswo", "exp": 1, "sub": "1"} {
		f.change = func(claims fields) { claims[name] = value }
		goes(s.browser(), start, "/#/login?problem=signin-failed")
	}
	f.change = nil
	goes(s.browser(), start+"/callback?code=der-code&state=x", "/#/login?problem=signin-expired")
	f.refuse = true
	goes(s.browser(), start, "/#/login?problem=signin-denied")

	config["address"], config["active"] = f.URL, false
	admin.do("PUT", settings, config)
	goes(s.browser(), start, "/#/login?problem=signin-off")
	if ways := s.browser().do("GET", "/api/me", nil).(map[string]any)["external"].([]any); len(ways) != 0 {
		t.Fatal(ways)
	}
}
