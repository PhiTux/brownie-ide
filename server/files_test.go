package main

import (
	"bytes"
	"io"
	"net/http"
	"net/url"
	"os"
	"testing"
)

// raw sends bytes and returns the status, the headers and the answer.
func (b *browser) raw(method, path string, body []byte) (int, http.Header, []byte) {
	b.t.Helper()
	r, _ := http.NewRequest(method, b.base+path, bytes.NewReader(body))
	r.Header.Set("Origin", b.base)
	response, err := b.http.Do(r)
	if err != nil {
		b.t.Fatal(err)
	}
	defer response.Body.Close()
	data, _ := io.ReadAll(response.Body)
	return response.StatusCode, response.Header, data
}

func TestTaskFiles(t *testing.T) {
	l := newLesson(t)
	upload := func(b *browser, task, name, content string) int {
		t.Helper()
		status, _, _ := b.raw("POST", "/api/tasks/"+task+"/files?name="+url.QueryEscape(name), []byte(content))
		return status
	}
	files := func(task string) []any { return obj(l.teacher.do("GET", "/api/tasks/"+task, nil))["files"].([]any) }
	path := func(task string, file any) string {
		return "/api/tasks/" + task + "/files/" + obj(file)["id"].(string) + "/x.pdf"
	}

	for name, content := range map[string]string{"Blatt.pdf": "<html>", "Blatt.html": "%PDF-1.7", "": "%PDF-1.7"} {
		if upload(l.teacher, l.privateTask, name, content) != 400 {
			t.Fatal(name, content)
		}
	}
	if status := upload(l.teacher, l.privateTask, "Groß.pdf", "%PDF-"+string(make([]byte, maxTaskFile))); status != 413 {
		t.Fatal(status)
	}
	if upload(l.teacher, l.privateTask, "Übung 1.pdf", "%PDF-alt") != 200 || upload(l.teacher, l.privateTask, "Übung 1.pdf", "%PDF-neu") != 200 || upload(l.teacher, l.privateTask, "Anhang.PDF", "%PDF-zwei") != 200 {
		t.Fatal("not taken")
	}
	if upload(l.other, l.privateTask, "a.pdf", "%PDF-") != 404 || upload(l.mira, l.privateTask, "a.pdf", "%PDF-") != 403 {
		t.Fatal("somebody else may")
	}
	private := files(l.privateTask)
	if len(private) != 2 || obj(private[1])["name"] != "Übung 1.pdf" || len(files(l.task)) != 0 {
		t.Fatal(private)
	}

	// The course gets a copy of them.
	task := obj(l.teacher.do("POST", "/api/tasks/"+l.privateTask+"/courses", fields{"course": l.course}))["task"].(string)
	copied := files(task)
	if len(copied) != 2 || obj(copied[0])["id"] == obj(private[0])["id"] {
		t.Fatal(copied)
	}
	sees := func(b *browser, path string, want int) {
		t.Helper()
		if status, _, _ := b.raw("GET", path, nil); status != want {
			t.Fatal(status, "instead of", want)
		}
	}
	sees(l.mira, path(task, copied[1]), 404) // still a draft
	l.teacher.do("POST", "/api/tasks/"+task+"/publish", l.tests())
	l.teacher.do("PUT", "/api/tasks/"+task+"/courses/"+l.course, fields{"published": true})
	status, header, data := l.mira.raw("GET", path(task, copied[1]), nil)
	if status != 200 || string(data) != "%PDF-neu" || header.Get("Content-Type") != "application/pdf" || header.Get("Content-Disposition") != "inline; filename*=utf-8''%C3%9Cbung%201.pdf" {
		t.Fatal(status, header, string(data))
	}
	sees(l.other, path(task, copied[1]), 404)
	sees(l.mira, path(l.privateTask, private[1]), 404)
	sees(l.mira, path(task, private[1]), 404)
	sees(l.browser(), path(task, copied[1]), 401)
	if list := l.tasks(l.mira); len(list) != 1 || len(obj(list[0])["files"].([]any)) != 2 {
		t.Fatal(list)
	}
	project := obj(l.mira.do("POST", "/api/tasks/"+task+"/open", nil))["project"].(string)
	if info := obj(l.mira.do("GET", "/api/projects/"+project+"/task", nil)); len(info["files"].([]any)) != 2 {
		t.Fatal(info)
	}
	// Whoever leaves the course keeps the copy, with what belongs to it.
	l.teacher.do("DELETE", "/api/courses/"+l.course+"/members/"+l.miraID, nil)
	sees(l.mira, path(task, copied[1]), 200)

	// A file is there as long as a task has it.
	stored := func() int {
		l.s.removeUnusedFiles()
		entries, _ := os.ReadDir(l.s.path("files"))
		return len(entries)
	}
	if got := stored(); got != 2 {
		t.Fatal(got)
	}
	l.teacher.do("DELETE", "/api/tasks/"+task+"/files/"+obj(copied[0])["id"].(string), nil)
	l.mira.refused("denied", "DELETE", "/api/tasks/"+task+"/files/"+obj(copied[1])["id"].(string), nil)
	if len(files(task)) != 1 || len(files(l.privateTask)) != 2 || stored() != 2 {
		t.Fatal(files(task))
	}
	l.teacher.do("DELETE", "/api/projects/"+l.private, nil)
	sees(l.teacher, path(task, copied[1]), 200)
	if got := stored(); got != 1 {
		t.Fatal(got)
	}
	l.teacher.do("DELETE", "/api/tasks/"+task+"/courses/"+l.course, nil)
	if got := stored(); got != 0 {
		t.Fatal(got)
	}
}

func TestOwnProjectsInCourse(t *testing.T) {
	l := newLesson(t)
	course := "/api/courses/" + l.course
	folder := func(name string, parent any) string {
		return l.teacher.id("POST", course+"/folders", fields{"name": name, "parent": parent})
	}
	outer := folder("Klasse 10", nil)
	inner := folder("Woche 1", outer)
	begin := func(course string, folder any) fields {
		return fields{"name": "Spiel", "state": state("Spiel", map[string]string{"Spiel.java": "class Spiel {}"}), "course": course, "folder": folder}
	}
	own := func(b *browser) []any {
		t.Helper()
		return obj(b.do("GET", course+"/tasks", nil))["own"].([]any)
	}
	private := func(b *browser) int {
		t.Helper()
		return len(obj(b.do("GET", "/api/projects", nil))["projects"].([]any))
	}
	eva, _ := l.person(l.teacher, "Eva", "student")
	eva.refused("denied", "POST", "/api/projects", begin(l.course, nil))
	l.teacher.refused("denied", "POST", "/api/projects", begin(l.course, nil))
	l.mira.refused("not-found", "POST", "/api/projects", begin(l.course, "nothing"))
	id := l.mira.id("POST", "/api/projects", begin(l.course, inner))
	project := "/api/projects/" + id

	if list := own(l.mira); len(list) != 1 || obj(list[0])["folder"] != inner || obj(list[0])["title"] != "Spiel" || private(l.mira) != 0 {
		t.Fatal(list)
	}
	if len(own(l.ben)) != 0 || len(own(l.teacher)) != 0 {
		t.Fatal("others see it")
	}
	for _, b := range []*browser{l.ben, l.teacher, l.other} {
		b.refused("not-found", "GET", project, nil)
	}
	l.teacher.refused("not-found", "POST", project+"/request", nil)
	if info := obj(l.mira.do("GET", project, nil)); info["kind"] != "private" || info["course"] != "10b" {
		t.Fatal(info)
	}

	// Only its owner moves it, and only within the course.
	place := course + "/projects/" + id
	l.ben.refused("not-found", "PUT", place, fields{"folder": nil})
	l.teacher.refused("not-found", "PUT", place, fields{"folder": nil})
	l.mira.refused("not-found", "PUT", place, fields{"folder": "nothing"})
	l.mira.do("PUT", place, fields{"folder": nil})
	if list := own(l.mira); obj(list[0])["folder"] != nil {
		t.Fatal(list)
	}
	l.mira.do("PUT", place, fields{"folder": inner})
	l.teacher.do("DELETE", course+"/folders/"+inner, nil)
	if list := own(l.mira); obj(list[0])["folder"] != outer {
		t.Fatal(list)
	}
	l.teacher.do("DELETE", course+"/folders/"+outer, nil)
	if list := own(l.mira); obj(list[0])["folder"] != nil {
		t.Fatal(list)
	}

	// An invitation lets a teacher in.
	lea := obj(obj(l.teacher.do("GET", "/api/me", nil))["user"])["id"].(string)
	l.mira.do("PUT", project+"/shares/"+lea, fields{})
	l.teacher.do("GET", project, nil)
	if len(own(l.teacher)) != 0 {
		t.Fatal("listed for the teacher")
	}

	// Without the course it is among the other projects.
	l.teacher.do("PATCH", course, fields{"archived": true})
	if private(l.mira) != 1 {
		t.Fatal("lost in an archived course")
	}
	l.teacher.do("PATCH", course, fields{"archived": false})
	l.teacher.do("DELETE", course+"/members/"+l.miraID, nil)
	if private(l.mira) != 1 || obj(l.mira.do("GET", project, nil))["course"] != nil {
		t.Fatal("lost without the course")
	}
	l.teacher.do("POST", course+"/members", fields{"users": []string{l.miraID}})
	if private(l.mira) != 0 || len(own(l.mira)) != 1 {
		t.Fatal("not back in the course")
	}
	l.teacher.do("DELETE", course, nil)
	if private(l.mira) != 1 {
		t.Fatal("lost with the course")
	}
	l.mira.do("DELETE", project, nil)
}
