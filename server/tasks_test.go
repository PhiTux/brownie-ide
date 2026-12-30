package main

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"maps"
	"slices"
	"strings"
	"testing"
	"time"
)

func obj(value any) map[string]any { return value.(map[string]any) }

func TestCourses(t *testing.T) {
	s := newSchool(t)
	admin := s.admin()
	tom, tomID := s.person(admin, "Tom Test", "teacher")
	mira, miraID := s.person(admin, "Mira", "student")
	mira.do("PUT", "/api/me/settings", fields{"theme": "dark"})
	mira.do("PUT", "/api/me/settings", fields{"language": "en"})
	if has := obj(obj(mira.do("GET", "/api/me", nil))["settings"]); has["scopes"] != nil {
		t.Fatal(has)
	}
	mira.do("PUT", "/api/me/settings", fields{"scopes": false})
	mira.refused("invalid", "PUT", "/api/me/settings", fields{"theme": "rosa"})
	mira.do("PUT", "/api/me/settings", fields{"view": "rows"})
	mira.do("PUT", "/api/me/settings", fields{"sort": "created"})
	mira.do("PUT", "/api/me/settings", fields{"taskSort": "name"})
	mira.do("PUT", "/api/me/folder", fields{"folder": "abc"})
	if me := obj(mira.do("GET", "/api/me", nil)); me["folder"] != "abc" || me["taskFolder"] != nil {
		t.Fatal(me)
	}
	mira.do("PUT", "/api/me/folder", fields{"folder": nil})
	if me := obj(mira.do("GET", "/api/me", nil)); me["folder"] != nil {
		t.Fatal(me)
	}
	mira.refused("invalid", "PUT", "/api/me/folder", fields{"folder": strings.Repeat("x", 100)})
	mira.refused("invalid", "PUT", "/api/me/settings", fields{"sort": "size"})
	mira.refused("invalid", "PUT", "/api/me/settings", fields{"taskSort": "size"})
	if has := obj(obj(mira.do("GET", "/api/me", nil))["settings"]); has["theme"] != "dark" || has["language"] != "en" || has["scopes"] != false || has["view"] != "rows" || has["sort"] != "created" || has["taskSort"] != "name" {
		t.Fatal(has)
	}
	mira.refused("denied", "POST", "/api/courses", fields{"name": "Meiner", "year": "2026/27"})
	id := admin.id("POST", "/api/courses", fields{"name": "Informatik 10b", "year": "2026/27"})
	course := "/api/courses/" + id

	// Other teachers may change it as well.
	code := obj(admin.do("POST", course+"/code", nil))["code"].(string)
	if seen := obj(tom.do("GET", course, nil)); seen["code"] != code || seen["mine"] != false {
		t.Fatal(seen)
	}
	tom.do("PATCH", course, fields{"name": "Informatik 10c"})
	tom.do("POST", course+"/members", fields{"users": []string{miraID}})
	tom.do("DELETE", course+"/members/"+miraID, nil)
	tom.refused("not-found", "PATCH", "/api/courses/nothing", fields{"name": "X"})
	mira.refused("denied", "GET", course, nil)
	mira.refused("denied", "PATCH", course, fields{"name": "X"})
	mira.refused("denied", "PUT", course+"/teachers/"+miraID, fields{"substitute": true})
	tom.do("PUT", course+"/teachers/"+tomID, fields{"substitute": true})
	admin.refused("not-found", "PUT", course+"/teachers/"+miraID, fields{})

	mira.refused("code-wrong", "POST", "/api/join", fields{"code": "falsch"})
	mira.do("POST", "/api/join", fields{"code": " " + strings.ToLower(code[:2]) + "-" + code[2:]})
	if mine := mira.do("GET", "/api/courses", nil).([]any); len(mine) != 1 || obj(mine[0])["name"] != "Informatik 10c" {
		t.Fatal(mine)
	}
	guest := s.browser()
	guest.refused("code-wrong", "POST", "/api/register", fields{"code": "falsch", "name": "Ben", "login": "ben", "password": secret})
	guest.refused("login-taken", "POST", "/api/register", fields{"code": code, "name": "Ben", "login": "mira", "password": secret})
	guest.do("POST", "/api/register", fields{"code": code, "name": "Ben", "login": "ben", "password": secret, "role": "teacher"})
	if me := obj(obj(guest.do("GET", "/api/me", nil))["user"]); me["role"] != "student" || me["temporary"] != false {
		t.Fatal(me)
	}
	made := admin.do("POST", course+"/members", fields{"new": []any{fields{"name": "Cem"}}, "users": []string{tomID}}).([]any)
	if obj(made[0])["password"] == "" {
		t.Fatal(made)
	}
	if members := obj(admin.do("GET", course, nil))["members"].([]any); len(members) != 3 { // no teacher among them
		t.Fatal(members)
	}
	// The list of accounts tells the courses of members and teachers.
	coursesOf := func(user string) []any {
		for _, u := range admin.do("GET", "/api/users", nil).([]any) {
			if obj(u)["id"] == user {
				return obj(u)["courses"].([]any)
			}
		}
		t.Fatal("not listed")
		return nil
	}
	for _, user := range []string{miraID, tomID} {
		if in := coursesOf(user); len(in) != 1 || in[0] != id {
			t.Fatal(in)
		}
	}
	admin.do("DELETE", course+"/members/"+miraID, nil)
	if in := coursesOf(miraID); len(in) != 0 {
		t.Fatal(in)
	}
	if len(code) != 4 {
		t.Fatal(code)
	}
	// After 90 minutes nobody sees it or can use it.
	left := obj(admin.do("GET", course, nil))["codeUntil"].(float64) - float64(now())
	if left <= 89*60_000 || left > 90*60_000 {
		t.Fatal(left)
	}
	if _, err := s.s.db.Exec(`UPDATE courses SET code_until = ? WHERE id = ?`, now(), id); err != nil {
		t.Fatal(err)
	}
	if seen := obj(admin.do("GET", course, nil)); seen["code"] != nil || seen["codeUntil"] != nil {
		t.Fatal(seen)
	}
	mira.refused("code-wrong", "POST", "/api/join", fields{"code": code})
	guest.refused("code-wrong", "POST", "/api/register", fields{"code": code, "name": "Neu", "login": "neu", "password": secret})
	code = obj(admin.do("POST", course+"/code", nil))["code"].(string)
	for range guessesPerMinute {
		guest.call("POST", "/api/register", fields{"code": "falsch", "name": "Ben", "login": "neu", "password": secret})
	}
	guest.refused("slow-down", "POST", "/api/register", fields{"code": code, "name": "Neu", "login": "neu", "password": secret})
	admin.do("DELETE", course+"/code", nil)
	mira.refused("code-wrong", "POST", "/api/join", fields{"code": code})
	admin.do("DELETE", course+"/teachers/"+tomID, nil)
	me := obj(obj(admin.do("GET", "/api/me", nil))["user"])["id"].(string)
	admin.refused("last-teacher", "DELETE", course+"/teachers/"+me, nil)
	admin.do("DELETE", course, nil)
}

// lesson is a course with a published task.
type lesson struct {
	*school
	teacher, other, mira, ben *browser
	miraID, course, task      string
	template, solution        string
	// What the teacher has made these of.
	private, privateTask string
}

const testSource = "import org.junit.jupiter.api.Test;\nclass KontoTest { @Test void a() {} }"

func (l *lesson) tests() fields {
	return fields{
		"list":    []test{{"1", "KontoTest", "Einzahlen"}, {"2", "GeheimTest", "Geheim"}},
		"hidden":  []string{"GeheimTest"},
		"classes": map[string][]byte{"KontoTest": []byte("eins"), "KontoTest$1": []byte("innen"), "GeheimTest": []byte("zwei"), "GeheimTest$1": []byte("drei")},
	}
}

func (l *lesson) due(at time.Time) {
	l.t.Helper()
	l.teacher.do("PUT", "/api/tasks/"+l.task+"/courses/"+l.course, fields{"due": at.UnixMilli(), "published": true})
}

func (l *lesson) taskOf(project string) string {
	l.t.Helper()
	return obj(l.teacher.do("GET", "/api/projects/"+project, nil))["task"].(string)
}

// tasks is what somebody sees in the course.
func (l *lesson) tasks(b *browser) []any {
	l.t.Helper()
	return obj(b.do("GET", "/api/courses/"+l.course+"/tasks", nil))["tasks"].([]any)
}

func newLesson(t *testing.T) *lesson {
	l := &lesson{school: newSchool(t)}
	l.teacher = l.admin()
	l.other, _ = l.person(l.teacher, "Tom Test", "teacher")
	l.mira, l.miraID = l.person(l.teacher, "Mira", "student")
	var benID string
	l.ben, benID = l.person(l.teacher, "Ben", "student")
	l.course = l.teacher.id("POST", "/api/courses", fields{"name": "10b", "year": "2026/27"})
	l.teacher.do("POST", "/api/courses/"+l.course+"/members", fields{"users": []string{l.miraID, benID}})
	l.private = l.teacher.id("POST", "/api/projects", fields{"name": "Konto", "state": state("Konto", map[string]string{"Konto.java": "class Konto {}", "Bank.java": "class Bank {}"})})
	solution := l.teacher.id("POST", "/api/projects", fields{"name": "Konto fertig", "state": state("Konto fertig", map[string]string{"Konto.java": "class Konto { int stand; }", "Bank.java": "class Bank {}", "KontoTest.java": testSource})})
	l.privateTask = l.taskOf(l.private)
	l.teacher.do("PATCH", "/api/tasks/"+l.privateTask, fields{"text": "Schreibe ein Konto."})
	l.teacher.do("POST", "/api/tasks/"+l.privateTask+"/solution", fields{"project": solution})
	l.task = obj(l.teacher.do("POST", "/api/tasks/"+l.privateTask+"/courses", fields{"course": l.course}))["task"].(string)
	made := obj(l.teacher.do("GET", "/api/tasks/"+l.task, nil))
	l.template, l.solution = made["project"].(string), made["solution"].(string)
	if l.task == l.privateTask || l.template == l.private || l.solution == solution {
		t.Fatal("not a copy", made)
	}
	l.due(time.Now().Add(time.Hour))
	return l
}

func TestTasks(t *testing.T) {
	l := newLesson(t)
	task := "/api/tasks/" + l.task
	if list := l.tasks(l.mira); len(list) != 0 {
		t.Fatal("not published yet", list)
	}
	l.mira.refused("not-found", "POST", task+"/open", nil)
	l.other.refused("not-found", "GET", task, nil)
	l.other.refused("not-found", "GET", "/api/projects/"+l.solution, nil)
	l.mira.refused("denied", "GET", task, nil)
	l.teacher.do("POST", task+"/publish", l.tests())

	if list := l.tasks(l.mira); len(list) != 1 || obj(list[0])["tests"] != 1.0 || obj(list[0])["project"] != nil || obj(list[0])["title"] != "Konto" {
		t.Fatal(list)
	}
	id := obj(l.mira.do("POST", task+"/open", nil))["project"].(string)
	project := "/api/projects/" + id
	if again := obj(l.mira.do("POST", task+"/open", nil))["project"]; again != id {
		t.Fatal("a second copy")
	}
	for _, other := range []*browser{l.ben, l.teacher, l.other} {
		other.refused("not-found", "GET", project+"/files", nil)
	}
	l.mira.refused("not-found", "GET", "/api/projects/"+l.solution+"/files", nil)
	l.mira.refused("not-found", "GET", "/api/projects/"+l.template+"/files", nil)
	l.mira.refused("denied", "GET", project+"/solution", nil)
	info := obj(l.mira.do("GET", project+"/task", nil))
	if len(info["tests"].([]any)) != 1 || info["hidden"] != 1.0 || info["over"] != false || info["result"] != nil || strings.Contains(asJSON(info), "Geheim") {
		t.Fatal(info)
	}

	// The teacher changes both files, the student one of them.
	doc, c := l.mira.open(id)
	if !synced(c) {
		t.Fatal("not connected")
	}
	write(doc, "Konto.java", "class Konto { int meins; }")
	until(t, "the change", func() bool {
		now, _ := l.s.rooms.content(id)
		return strings.Contains(now.texts["Konto.java"], "meins")
	})
	template, c := l.teacher.open(l.template)
	if !synced(c) {
		t.Fatal("not connected")
	}
	write(template, "Konto.java", "class Konto { /* neu */ }")
	write(template, "Bank.java", "class Bank { /* neu */ }")
	write(template, "Kunde.java", "class Kunde {}")
	until(t, "the change", func() bool {
		now, _ := l.s.rooms.content(l.template)
		return now.texts["Kunde.java"] != ""
	})
	l.mira.do("POST", task+"/open", nil)
	if textOf(doc, "Kunde.java") != "" {
		t.Fatal("not published, but there")
	}
	write(template, "KontoTest.java", testSource)
	until(t, "the change", func() bool {
		now, _ := l.s.rooms.content(l.template)
		return now.texts["KontoTest.java"] != ""
	})
	changes := func() string { return asJSON(obj(l.teacher.do("GET", task, nil))["changes"]) }
	// The test in the template is none of the task, as there is a solution.
	if got := changes(); got != `["template"]` {
		t.Fatal(got)
	}
	l.teacher.do("POST", task+"/publish", l.tests())
	if got := changes(); got != `[]` {
		t.Fatal(got)
	}
	ended, c := l.teacher.open(l.solution)
	if !synced(c) {
		t.Fatal("not connected")
	}
	write(ended, "KontoTest.java", testSource+"\n")
	until(t, "the changed test", func() bool { return changes() == `["tests"]` })
	write(ended, "KontoTest.java", testSource)
	until(t, "the test as before", func() bool { return changes() == `[]` })
	l.mira.do("POST", task+"/open", nil)
	until(t, "the new template", func() bool { return textOf(doc, "Kunde.java") != "" })
	if textOf(doc, "KontoTest.java") != "" {
		t.Fatal("students got the tests")
	}
	if textOf(doc, "Bank.java") != "class Bank { /* neu */ }" || textOf(doc, "Konto.java") != "class Konto { int meins; }" {
		t.Fatal(readContent(doc).texts)
	}
	if info := obj(l.mira.do("GET", project+"/task", nil)); asJSON(info["conflicts"]) != `["Konto.java"]` {
		t.Fatal(info)
	}
	if texts := obj(l.mira.do("GET", project+"/template", nil)); texts["Konto.java"] != "class Konto { /* neu */ }" {
		t.Fatal(texts)
	}
	l.mira.do("DELETE", project+"/conflicts", fields{"path": "Konto.java"})
	if info := obj(l.mira.do("GET", project+"/task", nil)); asJSON(info["conflicts"]) != `[]` {
		t.Fatal(info)
	}

	// Who deletes the task does not take the work away.
	l.mira.refused("denied", "DELETE", project, nil)
	l.other.refused("not-found", "DELETE", "/api/projects/"+l.template, nil)
	l.teacher.refused("denied", "DELETE", "/api/projects/"+l.template, nil) // only the course has it
	l.teacher.do("DELETE", "/api/projects/"+l.private, nil)
	l.teacher.do("GET", "/api/projects/"+l.solution, nil)
	l.teacher.do("DELETE", task+"/courses/"+l.course, nil)
	l.teacher.refused("not-found", "GET", "/api/projects/"+l.solution, nil)
	l.mira.do("DELETE", project, nil)
}

func TestWorkingTime(t *testing.T) {
	l := newLesson(t)
	task := "/api/tasks/" + l.task
	l.teacher.do("POST", task+"/publish", l.tests())
	id := obj(l.mira.do("POST", task+"/open", nil))["project"].(string)
	project := "/api/projects/" + id
	hash := hashSources(map[string]string{"Konto.java": "class Konto {}", "Bank.java": "class Bank {}"})

	// A test run, as the web app does it.
	run := func(b *browser, results []testResult, spoil string) (int, any) {
		t.Helper()
		got := obj(b.do("POST", project+"/tests", fields{"hash": hash}))
		key, _ := base64.StdEncoding.DecodeString(got["key"].(string))
		data, _ := base64.StdEncoding.DecodeString(got["data"].(string))
		block, _ := aes.NewCipher(key)
		gcm, _ := cipher.NewGCM(block)
		plain, err := gcm.Open(nil, data[:12], data[12:], nil)
		if err != nil {
			t.Fatal(err)
		}
		var classes map[string][]byte
		if json.Unmarshal(plain, &classes); len(classes) != 2 || string(classes["KontoTest"]) != "eins" {
			t.Fatal(classes)
		}
		text := asJSON(results)
		mac := hmac.New(sha256.New, key)
		mac.Write([]byte(got["run"].(string) + "\n" + hash + "\n" + text))
		return b.call("POST", project+"/results", fields{"run": got["run"], "results": text + spoil, "signature": mac.Sum(nil)})
	}
	l.mira.refused("changed", "POST", project+"/tests", fields{"hash": "x"})
	l.ben.refused("not-found", "POST", project+"/tests", fields{"hash": hash})
	if status, _ := run(l.mira, []testResult{{ID: "1", Status: "passed"}}, " "); status == 200 {
		t.Fatal("a changed result was accepted")
	}
	if status, answer := run(l.mira, []testResult{{ID: "1", Status: "failed", Message: "Stand"}, {ID: "2", Status: "passed"}}, ""); status != 200 {
		t.Fatal(answer)
	}
	table := func() map[string]any {
		t.Helper()
		rows := l.teacher.do("GET", task+"/courses/"+l.course, nil).([]any)
		if len(rows) != 2 || obj(rows[0])["project"] != nil {
			t.Fatal(rows)
		}
		return obj(rows[1])
	}
	if row := table(); row["open"] != false || row["over"] != false || len(obj(row["own"])["results"].([]any)) != 1 {
		t.Fatal(row)
	}
	l.teacher.refused("not-found", "GET", project+"/due", nil)
	l.other.refused("not-found", "GET", task+"/courses/"+l.course, nil)

	// The time is over.
	doc, c := l.mira.open(id)
	if !synced(c) {
		t.Fatal("not connected")
	}
	l.due(time.Now().Add(-time.Second))
	l.s.db.Exec(`UPDATE projects SET created = 0`)
	l.s.endWorkingTimes()
	write(doc, "Konto.java", "class Konto { int spaeter; }")
	until(t, "the late change", func() bool {
		now, _ := l.s.rooms.content(id)
		return strings.Contains(now.texts["Konto.java"], "spaeter")
	})
	files := obj(l.teacher.do("GET", project+"/due", nil))
	if text, _ := base64.StdEncoding.DecodeString(files["Konto.java"].(string)); string(text) != "class Konto {}" {
		t.Fatalf("%s", text)
	}
	l.teacher.do("PUT", project+"/check", fields{"hash": hash, "results": []testResult{{ID: "2", Status: "passed"}}})
	hash = hashSources(map[string]string{"Konto.java": "class Konto { int spaeter; }", "Bank.java": "class Bank {}"})
	if status, answer := run(l.mira, []testResult{{ID: "1", Status: "passed"}}, ""); status != 200 {
		t.Fatal(answer)
	}
	row := table()
	if status := obj(obj(row["own"])["results"].([]any)[0])["status"]; row["open"] != true || row["over"] != true || status != "failed" {
		t.Fatal(row)
	}
	if check := obj(row["check"])["results"].([]any); len(check) != 2 || obj(check[0])["status"] != "failed" || obj(check[1])["status"] != "passed" {
		t.Fatal(check)
	}
	if info := obj(l.mira.do("GET", project+"/task", nil)); obj(obj(info["result"])["results"].([]any)[0])["status"] != "passed" || info["solution"] != false {
		t.Fatal(info)
	}
	// The end of the working time alone does not show the solution.
	l.mira.refused("not-found", "GET", task+"/solution", nil)
	l.mira.refused("denied", "GET", project+"/solution", nil)
	l.teacher.do("PUT", task+"/courses/"+l.course, fields{"showSolution": true})
	if info := obj(l.mira.do("GET", project+"/task", nil)); info["solution"] != true || info["over"] != true {
		t.Fatal(info)
	}
	for _, who := range []struct {
		b    *browser
		copy any
	}{{l.ben, nil}, {l.mira, id}, {l.teacher, nil}} {
		seen := obj(who.b.do("GET", task+"/solution", nil))
		state, _ := base64.StdEncoding.DecodeString(seen["state"].(string))
		content, err := contentOf(state)
		if err != nil || seen["copy"] != who.copy || seen["title"] != "Konto" || content.texts["Konto.java"] != "class Konto { int stand; }" || strings.Contains(string(state), "KontoTest") {
			t.Fatal(err, seen)
		}
	}
	l.other.refused("not-found", "GET", task+"/solution", nil)
	l.mira.refused("not-found", "GET", "/api/projects/"+l.solution, nil)
	solution := obj(l.mira.do("GET", project+"/solution", nil))
	if len(solution) != 2 || solution["KontoTest.java"] != nil {
		t.Fatal(solution)
	}
	if list := l.tasks(l.mira); obj(list[0])["passed"] != 1.0 {
		t.Fatal(list)
	}

	// The teacher edits, which the history shows.
	work, c := l.teacher.open(id)
	if !synced(c) {
		t.Fatal("the teacher can't open it")
	}
	write(work, "Konto.java", "class Konto { /* so */ }")
	until(t, "the teacher's change", func() bool { return strings.Contains(textOf(doc, "Konto.java"), "so") })
	l.mira.do("POST", project+"/versions", fields{"kind": "auto"})
	versions := l.mira.do("GET", project+"/versions", nil).([]any)
	if authors := obj(versions[0])["authors"].([]any); !slices.Contains(authors, any("Lea Lehrkraft")) || obj(versions[1])["kind"] != "due" {
		t.Fatal(versions)
	}

	// More time: the teacher has to stay outside again.
	l.due(time.Now().Add(time.Hour))
	l.teacher.refused("not-found", "GET", project, nil)
	until(t, "the teacher's connection to end", func() bool {
		l.s.rooms.mu.Lock()
		defer l.s.rooms.mu.Unlock()
		return len(l.s.rooms.conns) == 1
	})
	if row := table(); row["check"] != nil || obj(obj(row["own"])["results"].([]any)[0])["status"] != "passed" {
		t.Fatal(row)
	}

	// Without an end, the teacher may open it at any time, and no result is late.
	l.teacher.do("PUT", task+"/courses/"+l.course, fields{"due": nil})
	l.teacher.do("GET", project, nil)
	l.other.refused("not-found", "GET", project, nil)
	l.s.endWorkingTimes()
	present, _ := l.s.rooms.content(id)
	hash = hashSources(present.texts)
	if status, answer := run(l.mira, []testResult{{ID: "1", Status: "failed"}}, ""); status != 200 {
		t.Fatal(answer)
	}
	if row := table(); row["open"] != true || row["over"] != true || obj(obj(row["own"])["results"].([]any)[0])["status"] != "failed" {
		t.Fatal(row)
	}
	if info := obj(l.mira.do("GET", project+"/task", nil)); info["due"] != nil || info["over"] != false {
		t.Fatal(info)
	}
	// An end puts the teacher outside again.
	l.due(time.Now().Add(time.Hour))
	l.teacher.refused("not-found", "GET", project, nil)
}

func TestTeacherLeaves(t *testing.T) {
	l := newLesson(t)
	lea := obj(obj(l.teacher.do("GET", "/api/me", nil))["user"])["id"].(string)
	admin, _ := l.person(l.teacher, "Ada Admin", "admin")
	tom := obj(obj(l.other.do("GET", "/api/me", nil))["user"])["id"].(string)
	// The only teacher of a course: somebody else has to get it.
	path := "/api/users/" + lea
	admin.refused("only-teacher", "DELETE", path, nil)
	admin.refused("only-teacher", "DELETE", path, fields{"courses": fields{l.course: l.miraID}})
	admin.refused("only-teacher", "DELETE", path, fields{"courses": fields{l.course: lea}})
	admin.refused("only-teacher", "PATCH", path, fields{"role": "student", "admin": false})
	l.teacher.do("GET", "/api/tasks/"+l.task, nil)
	admin.do("DELETE", path, fields{"courses": fields{l.course: tom}})
	l.other.do("GET", "/api/tasks/"+l.task, nil)
	l.other.do("GET", "/api/projects/"+l.solution+"/files", nil)
	if list := obj(l.other.do("GET", "/api/projects", nil))["projects"].([]any); len(list) != 0 {
		t.Fatal(list) // what was private is gone with the account
	}
	if list := l.tasks(l.other); len(list) != 1 {
		t.Fatal(list)
	}
}

func TestTeacherLeavesOthers(t *testing.T) {
	l := newLesson(t)
	me := func(b *browser) string { return obj(obj(b.do("GET", "/api/me", nil))["user"])["id"].(string) }
	lea, tom := me(l.teacher), me(l.other)
	admin, _ := l.person(l.teacher, "Ada Admin", "admin")
	l.teacher.do("PUT", "/api/courses/"+l.course+"/teachers/"+tom, fields{"substitute": true})
	// A course of its own without tasks counts as well.
	empty := obj(l.teacher.do("POST", "/api/courses", fields{"name": "Leer", "year": ""}))["id"].(string)
	admin.refused("only-teacher", "DELETE", "/api/users/"+lea, nil)
	admin.do("DELETE", "/api/users/"+lea, fields{"courses": fields{empty: "delete"}})
	admin.refused("not-found", "GET", "/api/courses/"+empty, nil)
	if list := l.tasks(l.other); len(list) != 1 {
		t.Fatal(list)
	}
	l.other.do("PATCH", "/api/tasks/"+l.task, fields{"text": "Neu."})

	// With another teacher there, a new role is no problem either.
	eva, evaID := l.person(admin, "Eva", "teacher")
	l.other.do("PUT", "/api/courses/"+l.course+"/teachers/"+evaID, fields{"substitute": false})
	admin.do("PATCH", "/api/users/"+tom, fields{"role": "student", "admin": false})
	l.other.refused("denied", "PATCH", "/api/tasks/"+l.task, fields{"text": "Meins."})
	eva.do("GET", "/api/projects/"+l.solution+"/files", nil)

	// The course goes with its last teacher, but not what students have made.
	eva.do("POST", "/api/tasks/"+l.task+"/publish", l.tests())
	hers := l.mira.copyOf(l.task)
	admin.do("DELETE", "/api/users/"+evaID, fields{"courses": fields{l.course: "delete"}})
	admin.refused("not-found", "GET", "/api/courses/"+l.course, nil)
	if info := obj(l.mira.do("GET", "/api/projects/"+hers, nil)); info["kind"] != "private" || info["mayWrite"] != true {
		t.Fatal(info)
	}
}

func TestProjectsAndTasks(t *testing.T) {
	l := newLesson(t)
	projects := func(b *browser) []any { return obj(b.do("GET", "/api/projects", nil))["projects"].([]any) }
	// The solution is only there with its project.
	list := projects(l.teacher)
	if len(list) != 1 || obj(list[0])["id"] != l.private || obj(list[0])["task"] != l.privateTask || obj(list[0])["solution"] == l.solution || asJSON(obj(list[0])["courses"]) != `["10b"]` {
		t.Fatal(list)
	}
	if info := obj(l.teacher.do("GET", "/api/projects/"+l.solution, nil)); info["kind"] != "solution" || info["course"] != "10b" || info["name"] != "Konto" || info["project"] != l.template || info["task"] != l.task {
		t.Fatal(info)
	}
	// Once as a solution, it can't be given to a course or used again.
	task := "/api/tasks/" + l.task
	second := l.teacher.id("POST", "/api/projects", fields{"name": "Zoo", "state": state("Zoo", map[string]string{"Zoo.java": "class Zoo {}"})})
	secondTask := "/api/tasks/" + l.taskOf(second)
	l.teacher.refused("not-found", "POST", secondTask+"/solution", fields{"project": l.solution})
	l.teacher.refused("is-task", "POST", secondTask+"/solution", fields{"project": l.private})
	l.teacher.refused("not-found", "POST", secondTask+"/solution", fields{"project": l.template})
	l.teacher.refused("denied", "POST", secondTask+"/solution", fields{"project": second})
	l.teacher.refused("has-solution", "POST", task+"/solution", fields{"project": second})

	// Another teacher of the course works on both, but doesn't take them away.
	other := obj(obj(l.other.do("GET", "/api/me", nil))["user"])["id"].(string)
	l.other.refused("not-found", "GET", "/api/projects/"+l.template, nil)
	l.teacher.do("PUT", "/api/courses/"+l.course+"/teachers/"+other, fields{"substitute": false})
	if info := obj(l.other.do("GET", "/api/projects/"+l.template, nil)); info["task"] != l.task || info["mine"] != false {
		t.Fatal(info)
	}
	l.other.do("GET", "/api/projects/"+l.solution, nil)
	l.other.refused("not-found", "GET", "/api/projects/"+second, nil)
	// The private project stays private, and nothing done to the task changes it.
	l.other.refused("not-found", "GET", "/api/projects/"+l.private, nil)
	l.other.refused("not-found", "GET", "/api/tasks/"+l.privateTask, nil)
	l.other.do("PUT", "/api/projects/"+l.template+"/name", fields{"name": "Girokonto"})
	if name := obj(l.teacher.do("GET", "/api/projects/"+l.private, nil))["name"]; name != "Konto" {
		t.Fatal(name)
	}
	l.other.do("PUT", "/api/projects/"+l.template+"/name", fields{"name": "Konto"})
	l.other.refused("not-found", "DELETE", "/api/projects/"+l.template, nil)
	l.other.refused("denied", "DELETE", task+"/solution", nil)

	// Apart again, and a new solution that begins like the project.
	l.teacher.do("DELETE", task+"/solution", nil)
	if list := projects(l.teacher); len(list) != 3 {
		t.Fatal(list)
	}
	// The course gets a copy of a private project as its solution, too.
	made := obj(l.teacher.do("POST", task+"/solution", fields{"project": second}))["project"].(string)
	if files := obj(l.other.do("GET", "/api/projects/"+made+"/files", nil)); made == second || files["Zoo.java"] == nil {
		t.Fatal(files)
	}
	l.other.refused("not-found", "GET", "/api/projects/"+second, nil)
	l.teacher.do("DELETE", task+"/solution", nil)
	if list := projects(l.teacher); len(list) != 4 {
		t.Fatal(list)
	}
	l.teacher.do("DELETE", "/api/projects/"+made, nil)
	solution := obj(l.teacher.do("POST", secondTask+"/solution", fields{"name": "Zoo (Lösung)"}))["project"].(string)
	if files := obj(l.teacher.do("GET", "/api/projects/"+solution+"/files", nil)); files["Zoo.java"] == nil {
		t.Fatal(files)
	}
	l.teacher.do("DELETE", "/api/projects/"+second, nil)
	l.teacher.refused("not-found", "GET", "/api/projects/"+solution, nil)

	// Without a solution there is nothing to show.
	l.teacher.do("POST", task+"/publish", l.tests())
	l.teacher.do("PUT", task+"/courses/"+l.course, fields{"showSolution": true})
	if list := l.tasks(l.mira); len(list) != 1 || obj(list[0])["showSolution"] != false {
		t.Fatal(list)
	}

	// Back to a draft: whoever has begun has the project among their own, until it is published again.
	begun := obj(l.mira.do("POST", task+"/open", nil))["project"]
	among := func() (found bool) {
		for _, p := range obj(l.mira.do("GET", "/api/projects", nil))["projects"].([]any) {
			found = found || obj(p)["id"] == begun
		}
		return
	}
	l.teacher.do("PUT", task+"/courses/"+l.course, fields{"published": false})
	if list := l.tasks(l.mira); len(list) != 0 || !among() {
		t.Fatal(list, among())
	}
	l.mira.refused("not-found", "POST", task+"/open", nil)
	l.teacher.do("PUT", task+"/courses/"+l.course, fields{"published": true})
	if list := l.tasks(l.mira); len(list) != 1 || obj(list[0])["project"] != begun || among() {
		t.Fatal(list, among())
	}

	// The folders of the course: students see them and can't change them.
	folders := "/api/courses/" + l.course + "/folders"
	l.mira.refused("denied", "POST", folders, fields{"name": "X"})
	above := l.teacher.id("POST", folders, fields{"name": "Klassen"})
	inside := l.other.id("POST", folders, fields{"name": "Konten", "parent": above})
	l.teacher.refused("invalid", "PATCH", folders+"/"+above, fields{"move": true, "parent": inside})
	l.teacher.do("PUT", task+"/courses/"+l.course, fields{"folder": inside})
	foreign := l.teacher.id("POST", "/api/folders", fields{"name": "Meiner"})
	l.teacher.refused("not-found", "PUT", task+"/courses/"+l.course, fields{"folder": foreign})
	seen := obj(l.mira.do("GET", "/api/courses/"+l.course+"/tasks", nil))
	if len(seen["folders"].([]any)) != 2 || obj(seen["tasks"].([]any)[0])["folder"] != inside {
		t.Fatal(seen)
	}
	// The rest of what is set for the course stays.
	if own := obj(l.tasks(l.teacher)[0]); own["due"] == nil || own["showSolution"] != true || own["published"] != true {
		t.Fatal(own)
	}
	l.teacher.do("DELETE", folders+"/"+inside, nil)
	if seen := obj(l.tasks(l.mira)[0]); seen["folder"] != above {
		t.Fatal(seen)
	}

	// Another course gets a task of its own, which it sees only when it is published there.
	parallel := l.teacher.id("POST", "/api/courses", fields{"name": "10c", "year": ""})
	dora, doraID := l.person(l.teacher, "Dora", "student")
	l.teacher.do("POST", "/api/courses/"+parallel+"/members", fields{"users": []string{l.miraID, doraID}})
	l.teacher.refused("not-found", "PUT", task+"/courses/"+parallel, fields{"published": true})
	l.teacher.refused("not-found", "POST", task+"/courses", fields{"course": parallel, "folder": above})
	l.other.refused("denied", "POST", task+"/courses", fields{"course": parallel})
	own := obj(l.teacher.do("POST", task+"/courses", fields{"course": parallel}))["task"].(string)
	theirs := "/api/tasks/" + own
	copied := obj(l.teacher.do("GET", theirs, nil))
	if own == l.task || copied["project"] == l.template || copied["text"] != "Schreibe ein Konto." || copied["title"] != "Konto" || copied["published"] != nil || obj(copied["course"])["id"] != parallel {
		t.Fatal(copied)
	}
	if before := obj(l.teacher.do("GET", task, nil)); obj(before["course"])["id"] != l.course {
		t.Fatal(before)
	}
	if files := obj(l.teacher.do("GET", "/api/projects/"+copied["project"].(string)+"/files", nil)); files["Bank.java"] == nil {
		t.Fatal(files)
	}
	// Changes to one are not in the other.
	l.teacher.do("PATCH", theirs, fields{"text": "Anders."})
	if text := obj(l.teacher.do("GET", task, nil))["text"]; text != "Schreibe ein Konto." {
		t.Fatal(text)
	}
	drafts := func(b *browser) []any {
		return obj(b.do("GET", "/api/courses/"+parallel+"/tasks", nil))["tasks"].([]any)
	}
	if len(drafts(dora)) != 0 || len(drafts(l.mira)) != 0 || obj(drafts(l.teacher)[0])["published"] != false {
		t.Fatal("visible before it is published")
	}
	dora.refused("not-found", "POST", theirs+"/open", nil)
	dora.refused("not-found", "GET", theirs+"/solution", nil)
	l.teacher.do("POST", theirs+"/publish", l.tests())
	l.teacher.do("PUT", theirs+"/courses/"+parallel, fields{"published": true})
	if len(drafts(dora)) != 1 || obj(drafts(l.mira)[0])["project"] != nil {
		t.Fatal("not published")
	}
	dora.refused("not-found", "POST", task+"/open", nil)
	dora.do("POST", theirs+"/open", nil)
	// Taken away, it is gone, also if there has been work on it. What a student has made stays.
	before := len(projects(l.teacher))
	l.teacher.do("DELETE", theirs+"/courses/"+parallel, nil)
	if len(projects(l.teacher)) != before || len(projects(dora)) != 1 {
		t.Fatal(projects(l.teacher), projects(dora))
	}
	l.teacher.refused("not-found", "DELETE", theirs+"/courses/"+parallel, nil)
	l.teacher.refused("not-found", "GET", theirs, nil)
	// With the course, all of them are.
	unused := obj(l.teacher.do("POST", "/api/tasks/"+l.privateTask+"/courses", fields{"course": parallel}))["task"].(string)
	l.teacher.do("DELETE", "/api/tasks/"+unused+"/courses/"+parallel, nil)
	l.teacher.refused("not-found", "GET", "/api/tasks/"+unused, nil)
	unused = obj(l.teacher.do("POST", "/api/tasks/"+l.privateTask+"/courses", fields{"course": parallel}))["task"].(string)
	changed := obj(l.teacher.do("POST", "/api/tasks/"+l.privateTask+"/courses", fields{"course": parallel}))["task"].(string)
	l.teacher.do("PATCH", "/api/tasks/"+changed, fields{"text": "Neu."})
	l.teacher.do("POST", "/api/tasks/"+changed+"/publish", l.tests())
	l.teacher.do("PUT", "/api/tasks/"+changed+"/courses/"+parallel, fields{"published": true})
	hers := dora.copyOf(changed)
	l.teacher.do("DELETE", "/api/courses/"+parallel, nil)
	l.teacher.refused("not-found", "GET", "/api/tasks/"+unused, nil)
	l.teacher.refused("not-found", "GET", "/api/tasks/"+changed, nil)
	if list := projects(l.teacher); len(list) != before {
		t.Fatal(list)
	}
	// What a student has made stays.
	if info := obj(dora.do("GET", "/api/projects/"+hers, nil)); info["kind"] != "private" || info["mayWrite"] != true {
		t.Fatal(info)
	}
	l.teacher.do("GET", "/api/projects/"+l.private, nil)
	if len(l.tasks(l.teacher)) != 1 {
		t.Fatal("the task of the other course is gone")
	}

	// The copy is with the course, and with the projects when that is over.
	l.mira.do("PUT", "/api/me/course", fields{"course": l.course})
	if me := obj(l.mira.do("GET", "/api/me", nil)); me["course"] != l.course {
		t.Fatal(me)
	}
	l.mira.do("POST", task+"/open", nil)
	if list := projects(l.mira); len(list) != 0 {
		t.Fatal(list)
	}
	l.teacher.do("DELETE", task+"/courses/"+l.course, nil)
	if list := projects(l.mira); len(list) != 1 {
		t.Fatal(list)
	}
	stranger, _ := l.person(l.teacher, "Cem", "student")
	stranger.refused("not-found", "GET", "/api/courses/"+l.course+"/tasks", nil)
	stranger.do("PUT", "/api/me/course", fields{"course": l.course})
	if me := obj(stranger.do("GET", "/api/me", nil)); me["course"] != nil {
		t.Fatal(me)
	}
}

// copyOf opens the task and returns the project.
func (b *browser) copyOf(task string) string {
	b.t.Helper()
	return obj(b.do("POST", "/api/tasks/"+task+"/open", nil))["project"].(string)
}

// Teachers can work on a task like the class, without being one of it.
func TestTeacherWorksAlong(t *testing.T) {
	l := newLesson(t)
	task := "/api/tasks/" + l.task
	l.teacher.refused("not-found", "POST", task+"/open", nil) // not published
	l.teacher.do("POST", task+"/publish", l.tests())
	l.other.refused("not-found", "POST", task+"/open", nil)

	if entry := obj(l.tasks(l.teacher)[0]); entry["begun"] != false || entry["opened"] != 0.0 {
		t.Fatal(entry)
	}
	id := l.teacher.copyOf(l.task)
	if again := l.teacher.copyOf(l.task); again != id {
		t.Fatal("a second copy")
	}
	project := "/api/projects/" + id
	info := obj(l.teacher.do("GET", project, nil))
	if info["kind"] != "copy" || info["course"] != "10b" || info["student"] != false || info["mine"] != true || info["mayWrite"] != true {
		t.Fatal(info)
	}
	// The solution is not offered in front of the class before it is released.
	if info := obj(l.teacher.do("GET", project+"/task", nil)); info["due"] == nil || info["course"] != "10b" || info["solution"] != false {
		t.Fatal(info)
	}
	entry := obj(l.tasks(l.teacher)[0])
	if entry["begun"] != true || entry["started"] != 0.0 || entry["opened"].(float64) < 1 || entry["project"] != l.template {
		t.Fatal(entry)
	}
	if rows := l.teacher.do("GET", task+"/courses/"+l.course, nil).([]any); len(rows) != 2 {
		t.Fatal(rows)
	}
	l.mira.refused("not-found", "GET", project, nil)
	mine := func() int { return len(obj(l.teacher.do("GET", "/api/projects", nil))["projects"].([]any)) }
	if mine() != 1 {
		t.Fatal("the copy is listed twice")
	}
	l.teacher.do("DELETE", task+"/courses/"+l.course, nil)
	if mine() != 2 {
		t.Fatal("the copy is not to be found")
	}

	// It stays when the task is deleted, as a project like any other.
	if info := obj(l.teacher.do("GET", project, nil)); info["kind"] != "private" || info["task"] == nil {
		t.Fatal(info)
	}
}

func TestDeletedTeacherHadCopies(t *testing.T) {
	l := newLesson(t)
	task := "/api/tasks/" + l.task
	l.teacher.do("POST", task+"/publish", l.tests())
	l.teacher.do("POST", task+"/open", nil)
	l.teacher.do("DELETE", task+"/courses/"+l.course, nil)
	admin, _ := l.person(l.teacher, "Ada Admin", "admin")
	lea := obj(obj(l.teacher.do("GET", "/api/me", nil))["user"])["id"].(string)
	admin.do("DELETE", "/api/users/"+lea, fields{"courses": fields{l.course: "delete"}})
}

func TestLastOpened(t *testing.T) {
	l := newLesson(t)
	l.teacher.do("POST", "/api/tasks/"+l.task+"/publish", l.tests())
	opened := func(b *browser) float64 { return obj(l.tasks(b)[0])["opened"].(float64) }
	id := l.mira.copyOf(l.task)
	l.mira.do("GET", "/api/projects/"+id, nil)
	if opened(l.mira) == 0 || opened(l.ben) != 0 || opened(l.teacher) != 0 {
		t.Fatal(opened(l.mira), opened(l.ben), opened(l.teacher))
	}
	l.teacher.do("PUT", "/api/tasks/"+l.task+"/opened", nil)
	first := opened(l.teacher)
	time.Sleep(5 * time.Millisecond)
	l.teacher.do("GET", "/api/projects/"+l.solution, nil)
	if first == 0 || opened(l.teacher) <= first {
		t.Fatal(first, opened(l.teacher))
	}
	l.mira.refused("denied", "PUT", "/api/tasks/"+l.task+"/opened", nil)
}

func TestNewAccountsComeIntoCourses(t *testing.T) {
	l := newLesson(t)
	second := l.teacher.id("POST", "/api/courses", fields{"name": "11a"})
	members := func(course string) int {
		return len(obj(l.teacher.do("GET", "/api/courses/"+course, nil))["members"].([]any))
	}
	l.teacher.do("POST", "/api/users?course="+l.course+"&course="+second, []any{fields{"name": "Eins"}, fields{"name": "Zwei"}})
	if members(l.course) != 4 || members(second) != 2 {
		t.Fatal(members(l.course), members(second))
	}
	l.teacher.do("POST", "/api/users?course="+second, []any{fields{"name": "Drei", "role": "teacher"}})
	if list := obj(l.teacher.do("GET", "/api/courses/"+second, nil))["teachers"].([]any); len(list) != 2 {
		t.Fatal(list)
	}
	// Also into the course of somebody else. If there is no such course, there is no account either.
	l.other.do("POST", "/api/users?course="+second, []any{fields{"name": "Vier"}})
	if members(second) != 3 {
		t.Fatal(members(second))
	}
	before := len(l.teacher.do("GET", "/api/users", nil).([]any))
	l.other.refused("not-found", "POST", "/api/users?course=nothing", []any{fields{"name": "Vier"}})
	if after := len(l.teacher.do("GET", "/api/users", nil).([]any)); after != before {
		t.Fatal("made in spite of that")
	}
}

// What the warning before it says.
func TestLeavingACourse(t *testing.T) {
	l := newLesson(t)
	task := "/api/tasks/" + l.task
	l.teacher.do("POST", task+"/publish", l.tests())
	id := l.mira.copyOf(l.task)
	l.due(time.Now().Add(-time.Hour))
	l.teacher.do("GET", "/api/projects/"+id+"/files", nil)
	member := "/api/courses/" + l.course + "/members"
	l.teacher.do("DELETE", member+"/"+l.miraID, nil)

	l.mira.refused("not-found", "GET", "/api/courses/"+l.course+"/tasks", nil)
	if list := obj(l.mira.do("GET", "/api/projects", nil))["projects"].([]any); len(list) != 1 || obj(list[0])["id"] != id {
		t.Fatal(list)
	}
	if info := obj(l.mira.do("GET", "/api/projects/"+id, nil)); info["mayWrite"] != true {
		t.Fatal(info)
	}
	l.mira.do("GET", "/api/projects/"+id+"/task", nil)
	l.teacher.refused("not-found", "GET", "/api/projects/"+id+"/files", nil)

	l.teacher.do("POST", member, fields{"users": []string{l.miraID}})
	l.teacher.do("GET", "/api/projects/"+id+"/files", nil)
	if entry := obj(l.tasks(l.mira)[0]); entry["project"] != id {
		t.Fatal(entry)
	}
}

func TestStartingOver(t *testing.T) {
	l := newLesson(t)
	task := "/api/tasks/" + l.task
	l.teacher.do("POST", task+"/publish", l.tests())
	l.mira.refused("not-found", "POST", task+"/restart", nil) // not begun yet
	id := obj(l.mira.do("POST", task+"/open", nil))["project"].(string)
	doc, c := l.mira.open(id)
	if !synced(c) {
		t.Fatal("not connected")
	}
	texts := func() map[string]string {
		now, err := l.s.rooms.content(id)
		if err != nil {
			t.Fatal(err)
		}
		return now.texts
	}
	work := func(text string) {
		write(doc, "Konto.java", text)
		write(doc, "Eigene.java", "class Eigene {}")
		until(t, "the work", func() bool { return texts()["Konto.java"] == text && texts()["Eigene.java"] != "" })
		if err := l.s.storeResult(id, "own", 1, "h", []testResult{}); err != nil {
			t.Fatal(err)
		}
	}
	results := func() (count int) {
		if err := l.s.db.QueryRow(`SELECT count(*) FROM results WHERE project_id = ?`, id).Scan(&count); err != nil {
			t.Fatal(err)
		}
		return count
	}
	work("class Konto { int meins; }")
	l.other.refused("not-found", "POST", task+"/restart", nil)
	l.ben.refused("not-found", "POST", task+"/restart", nil)
	l.teacher.do("PATCH", task, fields{"team": true})
	l.mira.refused("denied", "POST", task+"/restart", nil)
	l.teacher.do("PATCH", task, fields{"team": false})
	if again := obj(l.mira.do("POST", task+"/restart", nil))["project"]; again != id {
		t.Fatal("another copy")
	}
	fresh := map[string]string{"Konto.java": "class Konto {}", "Bank.java": "class Bank {}"}
	if now := texts(); !maps.Equal(now, fresh) || results() != 0 {
		t.Fatal(now, results())
	}
	// Who has it open sees that, and what there was is in the history.
	until(t, "the template", func() bool { return maps.Equal(readContent(doc).texts, fresh) })
	versions := l.mira.do("GET", "/api/projects/"+id+"/versions", nil).([]any)
	old, err := l.s.filesAt(id, obj(versions[1])["id"].(string))
	if err != nil || string(old["Konto.java"]) != "class Konto { int meins; }" || old["Eigene.java"] == nil {
		t.Fatal(old, err)
	}

	// After the end, the teacher still has what there was then.
	work("class Konto { int fertig; }")
	l.due(time.Now().Add(50 * time.Millisecond))
	time.Sleep(60 * time.Millisecond)
	l.mira.do("POST", task+"/restart", nil)
	if now := texts(); !maps.Equal(now, fresh) || results() != 1 {
		t.Fatal(now, results())
	}
	var commit string
	if err := l.s.db.QueryRow(`SELECT due_commit FROM copies WHERE project_id = ?`, id).Scan(&commit); err != nil {
		t.Fatal(err)
	}
	if old, err = l.s.filesAt(id, commit); err != nil || string(old["Konto.java"]) != "class Konto { int fertig; }" {
		t.Fatal(old, err)
	}
}
