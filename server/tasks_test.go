package main

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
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
	mira.refused("denied", "POST", "/api/courses", fields{"name": "Meiner", "year": "2026/27"})
	id := admin.id("POST", "/api/courses", fields{"name": "Informatik 10b", "year": "2026/27"})
	course := "/api/courses/" + id

	// Other teachers see the course, but not its code, and may not change it.
	code := obj(admin.do("POST", course+"/code", nil))["code"].(string)
	if seen := obj(tom.do("GET", course, nil)); seen["code"] != nil || seen["mine"] != false || seen["mayEdit"] != false {
		t.Fatal(seen)
	}
	tom.refused("denied", "PATCH", course, fields{"name": "X"})
	tom.refused("denied", "POST", course+"/members", fields{"users": []string{miraID}})
	tom.refused("denied", "PUT", course+"/teachers/"+tomID, fields{"substitute": false})
	mira.refused("denied", "GET", course, nil)
	tom.do("PUT", course+"/teachers/"+tomID, fields{"substitute": true})
	tom.do("PATCH", course, fields{"name": "Informatik 10c"})
	admin.refused("not-found", "PUT", course+"/teachers/"+miraID, fields{})

	mira.refused("code-wrong", "POST", "/api/join", fields{"code": "falsch"})
	mira.do("POST", "/api/join", fields{"code": " " + strings.ToLower(code[:4]) + "-" + code[4:]})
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
	admin.do("DELETE", course+"/members/"+miraID, nil)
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
	l.teacher.do("PUT", "/api/tasks/"+l.task+"/courses/"+l.course, fields{"due": at.UnixMilli(), "showSolution": true})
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
	l.task = l.teacher.id("POST", "/api/tasks", fields{"title": "Konto", "text": "Schreibe ein Konto.",
		"template": state("Konto", map[string]string{"Konto.java": "class Konto {}", "Bank.java": "class Bank {}"}),
		"solution": state("Konto", map[string]string{"Konto.java": "class Konto { int stand; }", "Bank.java": "class Bank {}", "KontoTest.java": testSource})})
	task := obj(l.teacher.do("GET", "/api/tasks/"+l.task, nil))
	l.template, l.solution = task["template"].(string), task["solution"].(string)
	l.due(time.Now().Add(time.Hour))
	return l
}

func TestTasks(t *testing.T) {
	l := newLesson(t)
	task := "/api/tasks/" + l.task
	if list := l.mira.do("GET", "/api/assignments", nil).([]any); len(list) != 0 {
		t.Fatal("not published yet", list)
	}
	l.mira.refused("not-found", "POST", task+"/open", nil)
	l.other.refused("not-found", "GET", task, nil)
	l.other.refused("not-found", "GET", "/api/projects/"+l.solution, nil)
	l.mira.refused("denied", "GET", task, nil)
	l.teacher.do("POST", task+"/publish", l.tests())

	if list := l.mira.do("GET", "/api/assignments", nil).([]any); len(list) != 1 || obj(list[0])["tests"] != 1.0 || obj(list[0])["project"] != nil || obj(list[0])["course"] != "10b" {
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
	l.teacher.refused("tests-in-template", "POST", task+"/publish", l.tests())
	write(template, "KontoTest.java", "class KontoTest {}")
	until(t, "the change", func() bool {
		now, _ := l.s.rooms.content(l.template)
		return now.texts["KontoTest.java"] != testSource
	})
	l.teacher.do("POST", task+"/publish", l.tests())
	l.mira.do("POST", task+"/open", nil)
	until(t, "the new template", func() bool { return textOf(doc, "Kunde.java") != "" })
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
	l.teacher.do("DELETE", task, nil)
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
	if info := obj(l.mira.do("GET", project+"/task", nil)); obj(obj(info["result"])["results"].([]any)[0])["status"] != "passed" || info["solution"] != true {
		t.Fatal(info)
	}
	solution := obj(l.mira.do("GET", project+"/solution", nil))
	if len(solution) != 2 || solution["KontoTest.java"] != nil {
		t.Fatal(solution)
	}
	if list := l.mira.do("GET", "/api/assignments", nil).([]any); obj(list[0])["passed"] != 1.0 {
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
}

func TestTeacherLeaves(t *testing.T) {
	l := newLesson(t)
	lea := obj(obj(l.teacher.do("GET", "/api/me", nil))["user"])["id"].(string)
	admin, _ := l.person(l.teacher, "Ada Admin", "admin")
	admin.refused("has-tasks", "DELETE", "/api/users/"+lea, nil)
	admin.refused("has-tasks", "DELETE", "/api/users/"+lea+"?tasks="+l.miraID, nil)
	admin.refused("has-tasks", "PATCH", "/api/users/"+lea, fields{"role": "student", "admin": false})
	tom := obj(obj(l.other.do("GET", "/api/me", nil))["user"])["id"].(string)
	admin.do("DELETE", "/api/users/"+lea+"?tasks="+tom, nil)
	l.other.do("GET", "/api/tasks/"+l.task, nil)
	l.other.do("GET", "/api/projects/"+l.solution+"/files", nil)
}
