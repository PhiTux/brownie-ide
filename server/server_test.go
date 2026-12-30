package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/reearth/ygo/crdt"
	"github.com/reearth/ygo/provider/client"
)

const secret = "ein gutes Passwort"

type browser struct {
	t    *testing.T
	base string
	http *http.Client
}

type school struct {
	t   *testing.T
	s   *Server
	url string
}

func newSchool(t *testing.T) *school {
	t.Helper()
	s, err := newServer(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	web := httptest.NewServer(s.with(testSite(t)))
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		s.close(ctx)
		web.Close()
	})
	return &school{t, s, web.URL}
}

func (s *school) browser() *browser {
	jar, _ := cookiejar.New(nil)
	return &browser{s.t, s.url, &http.Client{Jar: jar}}
}

// call sends a request and returns the status and the answer.
func (b *browser) call(method, path string, body any) (int, any) {
	b.t.Helper()
	data, _ := json.Marshal(body)
	r, _ := http.NewRequest(method, b.base+path, bytes.NewReader(data))
	r.Header.Set("Origin", b.base)
	response, err := b.http.Do(r)
	if err != nil {
		b.t.Fatal(err)
	}
	defer response.Body.Close()
	text, _ := io.ReadAll(response.Body)
	var result any
	if err := json.Unmarshal(text, &result); err != nil {
		b.t.Fatalf("%s %s: %d %s", method, path, response.StatusCode, text)
	}
	return response.StatusCode, result
}

func (b *browser) do(method, path string, body any) any {
	b.t.Helper()
	status, result := b.call(method, path, body)
	if status != 200 {
		b.t.Fatalf("%s %s: %d %v", method, path, status, result)
	}
	return result
}

func (b *browser) refused(code, method, path string, body any) {
	b.t.Helper()
	status, result := b.call(method, path, body)
	if status == 200 || result.(map[string]any)["error"] != code {
		b.t.Fatalf("%s %s: %d %v instead of %s", method, path, status, result, code)
	}
}

func (b *browser) id(method, path string, body any) string {
	b.t.Helper()
	return b.do(method, path, body).(map[string]any)["id"].(string)
}

func (s *school) admin() *browser {
	s.t.Helper()
	b := s.browser()
	b.do("POST", "/api/setup", fields{"code": s.s.setup, "school": "Testschule", "name": "Lea Lehrkraft", "login": "lehrkraft", "password": secret})
	return b
}

// person makes an account and logs in with it.
func (s *school) person(admin *browser, name, role string) (*browser, string) {
	s.t.Helper()
	user := admin.do("POST", "/api/users", []any{fields{"name": name, "role": role, "password": secret}}).([]any)[0].(map[string]any)
	b := s.browser()
	b.do("POST", "/api/login", fields{"login": user["login"], "password": secret})
	return b, user["id"].(string)
}

func state(name string, texts map[string]string) []byte {
	c := newContent(name)
	c.texts = texts
	return newState(c)
}

func (b *browser) project(name string, texts map[string]string) string {
	b.t.Helper()
	return b.id("POST", "/api/projects", fields{"name": name, "state": state(name, texts), "summary": fields{"classes": 1}})
}

// open connects to a project as the web app does.
func (b *browser) open(project string) (*crdt.Doc, *client.Client) {
	b.t.Helper()
	address, _ := url.Parse(b.base)
	header := http.Header{}
	for _, cookie := range b.http.Jar.Cookies(address) {
		header.Add("Cookie", cookie.String())
	}
	doc := crdt.New()
	c, err := client.New(client.Options{URL: strings.Replace(b.base, "http", "ws", 1) + "/api/sync/" + project, Doc: doc, Header: header, MaxBackoff: 100 * time.Millisecond})
	if err != nil {
		b.t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	b.t.Cleanup(func() { cancel(); _ = c.Close() })
	go func() { _ = c.Connect(ctx) }()
	return doc, c
}

func synced(c *client.Client) bool {
	select {
	case <-c.Synced():
		return true
	case <-time.After(500 * time.Millisecond):
		return false
	}
}

func until(t *testing.T, what string, is func() bool) {
	t.Helper()
	for range 500 {
		if is() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("waited in vain: %s", what)
}

func textOf(doc *crdt.Doc, path string) string { return readContent(doc).texts[path] }

func write(doc *crdt.Doc, path, text string) {
	files := doc.GetMap("files")
	doc.Transact(func(txn *crdt.Transaction) { files.Set(txn, path, newText(txn, text)) })
}

func TestAccounts(t *testing.T) {
	s := newSchool(t)
	guest := s.browser()
	if me := guest.do("GET", "/api/me", nil).(map[string]any); me["user"] != nil || me["setup"] != true {
		t.Fatal(me)
	}
	guest.refused("code-wrong", "POST", "/api/setup", fields{"code": "falsch"})
	admin := s.admin()
	guest.refused("not-found", "POST", "/api/setup", fields{"code": ""})
	guest.refused("login", "GET", "/api/projects", nil)

	// Two of the same name, with passwords made for them.
	made := admin.do("POST", "/api/users", []any{fields{"name": "Jörg  Weiß"}, fields{"name": "Jörg Weiß"}}).([]any)
	first, second := made[0].(map[string]any), made[1].(map[string]any)
	if first["login"] != "joerg.weiss" || second["login"] != "joerg.weiss2" || first["name"] != "Jörg Weiß" {
		t.Fatal(made)
	}
	student := s.browser()
	student.refused("login-wrong", "POST", "/api/login", fields{"login": "joerg.weiss", "password": "falsch"})
	student.do("POST", "/api/login", fields{"login": " Joerg.Weiss", "password": first["password"]})
	student.refused("change-password", "GET", "/api/projects", nil)
	student.refused("password-same", "POST", "/api/password", fields{"new": first["password"]})
	student.do("POST", "/api/password", fields{"new": secret})
	student.do("GET", "/api/projects", nil)
	student.refused("denied", "GET", "/api/users", nil)
	student.refused("password-wrong", "POST", "/api/password", fields{"old": "falsch", "new": secret})

	// A new password logs out everywhere.
	teacher, teacherID := s.person(admin, "Tom Test", "teacher")
	teacher.do("POST", "/api/users/"+first["id"].(string)+"/password", nil)
	student.refused("login", "GET", "/api/projects", nil)

	// One that the teacher has typed is temporary as well.
	reset := "/api/users/" + first["id"].(string) + "/password"
	teacher.refused("password-short", "POST", reset, fields{"password": "kurz"})
	if set := teacher.do("POST", reset, fields{"password": "vorgegeben"}).(map[string]any); set["password"] != "vorgegeben" {
		t.Fatal(set)
	}
	student.do("POST", "/api/login", fields{"login": "joerg.weiss", "password": "vorgegeben"})
	student.refused("change-password", "GET", "/api/projects", nil)

	// Only administrators rename the school.
	const settings = "/api/settings/school"
	teacher.refused("denied", "PUT", settings, fields{"name": "X"})
	admin.refused("name-invalid", "PUT", settings, fields{"name": " "})
	admin.do("PUT", settings, fields{"name": " Schule  am Bach "})
	if me := guest.do("GET", "/api/me", nil).(map[string]any); me["school"] != "Schule am Bach" {
		t.Fatal(me)
	}

	// Teachers manage students only.
	teacher.refused("denied", "POST", "/api/users", []any{fields{"name": "X", "role": "admin"}})
	teacher.refused("denied", "POST", "/api/users", []any{fields{"name": "X", "role": "teacher", "admin": true}})
	teacher.refused("denied", "PATCH", "/api/users/"+first["id"].(string), fields{"role": "admin"})
	teacher.refused("denied", "PATCH", "/api/users/"+first["id"].(string), fields{"role": "teacher", "admin": true})
	// But they can make others teachers, whom they do not manage then.
	promoted := teacher.do("POST", "/api/users", []any{fields{"name": "Neue Lehrkraft", "role": "teacher"}, fields{"name": "Referendar"}}).([]any)
	teacher.do("PATCH", "/api/users/"+obj(promoted[1])["id"].(string), fields{"role": "teacher"})
	for _, u := range promoted {
		teacher.refused("denied", "PATCH", "/api/users/"+obj(u)["id"].(string), fields{"role": "student"})
	}
	teacher.refused("denied", "POST", "/api/users/"+teacherID+"/password", nil)
	admin.refused("login-taken", "PATCH", "/api/users/"+teacherID, fields{"login": "LEHRKRAFT"})
	adminID := admin.do("GET", "/api/me", nil).(map[string]any)["user"].(map[string]any)["id"].(string)
	admin.refused("last-admin", "PATCH", "/api/users/"+adminID, fields{"role": "teacher", "admin": false})

	admin.do("PATCH", "/api/users/"+teacherID, fields{"disabled": true})
	teacher.refused("login", "GET", "/api/users", nil)

	for range freeAttempts {
		guest.refused("login-wrong", "POST", "/api/login", fields{"login": "lehrkraft", "password": "x"})
	}
	guest.refused("slow-down", "POST", "/api/login", fields{"login": "lehrkraft", "password": secret})

	admin.do("POST", "/api/logout", nil)
	admin.refused("login", "GET", "/api/users", nil)
}

func TestOtherSites(t *testing.T) {
	s := newSchool(t)
	r, _ := http.NewRequest("POST", s.url+"/api/logout", nil)
	r.Header.Set("Origin", "https://example.com")
	response, err := http.DefaultClient.Do(r)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusForbidden {
		t.Fatal(response.Status)
	}
}

func TestFolders(t *testing.T) {
	s := newSchool(t)
	admin := s.admin()
	mira, _ := s.person(admin, "Mira", "student")
	ben, _ := s.person(admin, "Ben", "student")
	a := mira.id("POST", "/api/folders", fields{"name": "Informatik"})
	b := mira.id("POST", "/api/folders", fields{"name": "Spiele", "parent": a})
	project := mira.project("Ampel", nil)
	mira.do("PUT", "/api/projects/"+project+"/folder", fields{"folder": b})
	mira.refused("invalid", "PATCH", "/api/folders/"+a, fields{"move": true, "parent": b})
	mira.refused("invalid", "PATCH", "/api/folders/"+a, fields{"move": true, "parent": a})
	ben.refused("not-found", "PATCH", "/api/folders/"+a, fields{"name": "Meins"})
	ben.refused("not-found", "POST", "/api/folders", fields{"name": "Meins", "parent": a})
	bens := ben.project("Zoo", nil)
	ben.refused("not-found", "PUT", "/api/projects/"+bens+"/folder", fields{"folder": b})
	mira.refused("not-found", "PUT", "/api/projects/"+bens+"/folder", fields{"folder": b})

	where := func() any {
		return mira.do("GET", "/api/projects", nil).(map[string]any)["projects"].([]any)[0].(map[string]any)["folder"]
	}
	mira.do("DELETE", "/api/folders/"+b, nil)
	if where() != a {
		t.Fatal(where())
	}
	mira.do("DELETE", "/api/folders/"+a, nil)
	if where() != nil {
		t.Fatal(where())
	}
}

func TestProjectIsPrivate(t *testing.T) {
	s := newSchool(t)
	admin := s.admin()
	mira, miraID := s.person(admin, "Mira", "student")
	id := mira.project("Ampel", map[string]string{"Ampel.java": "class Ampel {}"})
	for _, path := range []string{"", "/versions"} {
		admin.refused("not-found", "GET", "/api/projects/"+id+path, nil)
	}
	admin.refused("not-found", "DELETE", "/api/projects/"+id, nil)
	admin.refused("not-found", "PUT", "/api/projects/"+id+"/name", fields{"name": "X"})
	if _, c := admin.open(id); synced(c) {
		t.Fatal("the teacher can read a private project")
	}
	doc, c := mira.open(id)
	if !synced(c) || textOf(doc, "Ampel.java") != "class Ampel {}" {
		t.Fatal("the owner can't")
	}
	// Whoever is logged out can't go on writing.
	admin.do("POST", "/api/users/"+miraID+"/password", nil)
	until(t, "no connections", func() bool { s.s.rooms.mu.Lock(); defer s.s.rooms.mu.Unlock(); return len(s.s.rooms.conns) == 0 })
	write(doc, "Ampel.java", "zu spät")
	time.Sleep(300 * time.Millisecond)
	if now, _ := s.s.rooms.content(id); now.texts["Ampel.java"] != "class Ampel {}" {
		t.Fatal(now.texts)
	}
}

func TestEditingAndHistory(t *testing.T) {
	s := newSchool(t)
	admin := s.admin()
	mira, miraID := s.person(admin, "Mira Beispiel", "student")
	c := newContent("Grüße")
	c.texts = map[string]string{"Ampel.java": "class Ampel {}\n", "util/Größe.java": "package util;\nclass Größe {}\n", "README.TXT": "Hallo"}
	c.binaries = map[string][]byte{"bild.png": {0, 1, 2, 255}}
	c.positions = map[string]position{"Ampel.java": {30, 40}}
	c.packages = map[string]map[string]string{"": {"package.editor.width": "900", "target1.name": "Ampel", "target1.type": "ClassTarget", "target1.width": "200"}}
	id := mira.id("POST", "/api/projects", fields{"name": "Grüße", "state": newState(c)})
	versions := func() []any { return mira.do("GET", "/api/projects/"+id+"/versions", nil).([]any) }
	if len(versions()) != 0 {
		t.Fatal(versions())
	}
	mira.do("POST", "/api/projects/"+id+"/versions", fields{"kind": "auto"})

	one, c1 := mira.open(id)
	two, c2 := mira.open(id)
	if !synced(c1) || !synced(c2) {
		t.Fatal("not connected")
	}
	write(one, "Ampel.java", "class Ampel { int phase; } // € 🙂")
	until(t, "the other tab", func() bool { return strings.Contains(textOf(two, "Ampel.java"), "🙂") })
	mira.do("PUT", "/api/projects/"+id+"/name", fields{"name": "Ampeln"})
	until(t, "the new name", func() bool { return readContent(two).name == "Ampeln" })

	mira.refused("name-invalid", "POST", "/api/projects/"+id+"/versions", fields{"kind": "named", "label": " "})
	mira.do("POST", "/api/projects/"+id+"/versions", fields{"kind": "named", "label": "Mit Phase"})
	mira.do("POST", "/api/projects/"+id+"/versions", fields{"kind": "auto"}) // nothing new
	all := versions()
	if len(all) != 2 {
		t.Fatal(all)
	}
	latest, oldest := all[0].(map[string]any), all[1].(map[string]any)
	if latest["label"] != "Mit Phase" || latest["authors"].([]any)[0] != "Mira Beispiel" || oldest["kind"] != "auto" {
		t.Fatal(all)
	}
	files, err := s.s.filesAt(id, oldest["id"].(string))
	if err != nil {
		t.Fatal(err)
	}
	if string(files["Ampel.java"]) != "class Ampel {}\n" || string(files["bild.png"]) != "\x00\x01\x02\xff" || string(files["util/Größe.java"]) != c.texts["util/Größe.java"] {
		t.Fatal(files)
	}
	for _, line := range []string{"package.editor.width=900", "target1.width=200", "target1.x=30", "target1.y=40"} {
		if !strings.Contains(string(files["package.bluej"]), line+"\n") {
			t.Fatalf("%s is missing in\n%s", line, files["package.bluej"])
		}
	}
	if !strings.Contains(string(files["util/package.bluej"]), `Gr\u00F6\u00DFe`) {
		t.Fatalf("%s", files["util/package.bluej"])
	}
	mira.refused("not-found", "GET", "/api/projects/"+id+"/versions/"+strings.Repeat("0", 40), nil)

	// Real Git can read it, and finds no name of a person in it.
	if git, err := exec.LookPath("git"); err == nil {
		for _, args := range [][]string{{"fsck", "--strict"}, {"log", "--format=%an %ae %B"}} {
			out, err := exec.Command(git, append([]string{"--git-dir", s.s.repoPath(id)}, args...)...).CombinedOutput()
			if err != nil || strings.Contains(string(out), "Mira") || strings.Contains(string(out), "error") {
				t.Fatalf("%v %v\n%s", args, err, out)
			}
			if args[0] == "log" && !strings.Contains(string(out), miraID) {
				t.Fatalf("%s", out)
			}
		}
	}

	mira.do("DELETE", "/api/projects/"+id, nil)
	mira.refused("not-found", "GET", "/api/projects/"+id, nil)
	if repo, _, _ := s.s.head(id); repo != nil {
		t.Fatal("the repository is still there")
	}
}

func TestDataSurvivesRestart(t *testing.T) {
	dir := t.TempDir()
	s, err := newServer(dir)
	if err != nil {
		t.Fatal(err)
	}
	web := httptest.NewServer(s.with(testSite(t)))
	school := &school{t, s, web.URL}
	admin := school.admin()
	id := admin.project("Ampel", map[string]string{"A.java": "0"})
	doc, c := admin.open(id)
	if !synced(c) {
		t.Fatal("not connected")
	}
	for i := range 60 {
		write(doc, "A.java", strings.Repeat("x", i))
		time.Sleep(time.Millisecond)
	}
	until(t, "the last change", func() bool {
		now, _ := s.rooms.content(id)
		return len(now.texts["A.java"]) == 59
	})
	s.close(context.Background())
	web.Close()

	if s, err = newServer(dir); err != nil {
		t.Fatal(err)
	}
	defer s.close(context.Background())
	if s.setup != "" {
		t.Fatal("it wants to be set up again")
	}
	if now, err := s.rooms.content(id); err != nil || len(now.texts["A.java"]) != 59 {
		t.Fatal(now, err)
	}
	if err := (store{s}).Compact(t.Context(), id); err != nil {
		t.Fatal(err)
	}
	if now, err := s.rooms.content(id); err != nil || len(now.texts["A.java"]) != 59 {
		t.Fatal(now, err)
	}
}

func TestSavingRegularly(t *testing.T) {
	s := newSchool(t)
	admin := s.admin()
	id := admin.project("Ampel", map[string]string{"A.java": "0", "../böse": "x", ".git/config": "x", "a//b": "x"})
	if err := s.s.commit(id, "auto", ""); err != nil {
		t.Fatal(err)
	}
	versions, err := s.s.history(id)
	if err != nil || len(versions) != 1 {
		t.Fatal(versions, err)
	}
	files, _ := s.s.filesAt(id, versions[0].ID)
	if len(files) != 2 { // A.java and package.bluej
		t.Fatal(files)
	}
	var dirty int64
	if s.s.db.QueryRow(`SELECT dirty FROM projects WHERE id = ?`, id).Scan(&dirty); dirty != 0 {
		t.Fatal("still waiting to be saved")
	}
}

func TestNotesAndFirstPassword(t *testing.T) {
	s := newSchool(t)
	admin := s.admin()
	tom, _ := s.person(admin, "Tom Test", "teacher")
	mira, miraID := s.person(admin, "Mira", "student")
	noteOf := func(b *browser) any {
		for _, u := range b.do("GET", "/api/users", nil).([]any) {
			if obj(u)["id"] == miraID {
				return obj(u)["note"]
			}
		}
		t.Fatal("not listed")
		return nil
	}
	path := "/api/users/" + miraID + "/note"
	tom.do("PUT", path, fields{"text": " Abi 2028 "})
	// All teachers and administrators share it.
	if his, hers := noteOf(tom), noteOf(admin); his != "Abi 2028" || hers != "Abi 2028" {
		t.Fatal(his, hers)
	}
	admin.do("PUT", path, fields{"text": "Abi 2029", "before": "Abi 2028"})
	// He has not seen hers yet.
	tom.refused("note-changed", "PUT", path, fields{"text": "x", "before": "Abi 2028"})
	tom.refused("note-changed", "PUT", path, fields{"text": "", "before": "Abi 2028"})
	if his := noteOf(tom); his != "Abi 2029" {
		t.Fatal(his)
	}
	tom.do("PUT", path, fields{"text": "", "before": "Abi 2029"})
	if hers := noteOf(admin); hers != "" {
		t.Fatal(hers)
	}
	mira.refused("denied", "PUT", path, fields{"text": "x"})
	tom.refused("invalid", "PUT", path, fields{"text": strings.Repeat("x", 2001)})
	tom.refused("not-found", "PUT", "/api/users/nobody/note", fields{"text": "x"})
	admin.do("DELETE", "/api/users/"+miraID, nil)

	// One password for all holds for the first login only.
	made := tom.do("POST", "/api/users", []any{fields{"name": "Eins", "password": "kirschbaum", "temporary": true}, fields{"name": "Zwei", "password": "kirschbaum", "temporary": true}}).([]any)
	for _, u := range made {
		b := s.browser()
		b.do("POST", "/api/login", fields{"login": obj(u)["login"], "password": "kirschbaum"})
		b.refused("change-password", "GET", "/api/projects", nil)
	}
}
