package main

import (
	"fmt"
	"iter"
	"maps"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/reearth/ygo/crdt"
)

// content is what a project holds. In the browser it is a Yjs document, see
// web/src/lib/project/project.ts for its shape.
type content struct {
	name      string
	language  string // "python", or empty for Java
	texts     map[string]string
	binaries  map[string][]byte
	positions map[string]position
	packages  map[string]map[string]string // package.bluej by directory
	// Those that were made on purpose; they may be empty.
	directories map[string]bool
}

type position struct{ x, y int }

func newContent(name string) *content {
	return &content{name: name, texts: map[string]string{}, binaries: map[string][]byte{}, positions: map[string]position{}, packages: map[string]map[string]string{}, directories: map[string]bool{}}
}

func number(value any) int {
	switch n := value.(type) {
	case int64:
		return int(n)
	case float64:
		return int(n)
	case float32:
		return int(n)
	}
	return 0
}

// safePath tells whether a path stays within the project. Clients choose the
// paths, so they can be anything.
func safePath(path string) bool {
	if len(path) > 500 || strings.ContainsFunc(path, func(r rune) bool { return r < ' ' || r == '\\' || r == 0x7f }) {
		return false
	}
	for part := range strings.SplitSeq(path, "/") {
		if part == "" || part == "." || part == ".." || strings.EqualFold(part, ".git") {
			return false
		}
	}
	return true
}

func readContent(doc *crdt.Doc) *content {
	info, files, diagram, packages := doc.GetMap("info"), doc.GetMap("files"), doc.GetMap("diagram"), doc.GetMap("packages")
	c := newContent("")
	if name, _ := info.Get("name"); name != nil {
		c.name, _ = name.(string)
	}
	if language, _ := info.Get("language"); language != nil {
		c.language, _ = language.(string)
	}
	for _, path := range files.Keys() {
		if !safePath(path) {
			continue
		}
		file, _ := files.Get(path)
		switch file := file.(type) {
		case *crdt.YText:
			c.texts[path] = file.ToString()
		case []byte:
			c.binaries[path] = file
		}
	}
	for _, path := range diagram.Keys() {
		value, _ := diagram.Get(path)
		if at, ok := value.(map[string]any); ok {
			c.positions[path] = position{number(at["x"]), number(at["y"])}
		}
	}
	for _, directory := range packages.Keys() {
		value, _ := packages.Get(directory)
		properties, ok := value.(map[string]any)
		if !ok || (directory != "" && !safePath(strings.TrimSuffix(directory, "/"))) {
			continue
		}
		result := map[string]string{}
		for key, value := range properties {
			if text, ok := value.(string); ok {
				result[key] = text
			}
		}
		c.packages[directory] = result
	}
	for _, directory := range doc.GetMap("directories").Keys() {
		if safePath(directory) {
			c.directories[directory] = true
		}
	}
	return c
}

func openState(state []byte) (*crdt.Doc, error) {
	doc := crdt.New()
	if len(state) == 0 {
		return doc, nil
	}
	return doc, crdt.ApplyUpdateV1(doc, state, nil)
}

// incomplete tells whether updates are missing that others build on.
func incomplete(doc *crdt.Doc) bool {
	pending := doc.PendingStats()
	return pending.Items > 0 || pending.DeleteRanges > 0
}

func contentOf(state []byte) (*content, error) {
	doc, err := openState(state)
	if err != nil {
		return nil, err
	}
	return readContent(doc), nil
}

// newState makes a document without a past.
func newState(c *content) []byte {
	doc := crdt.New()
	info, files, diagram, packages, directories := doc.GetMap("info"), doc.GetMap("files"), doc.GetMap("diagram"), doc.GetMap("packages"), doc.GetMap("directories")
	doc.Transact(func(txn *crdt.Transaction) {
		info.Set(txn, "name", c.name)
		if c.language != "" {
			info.Set(txn, "language", c.language)
		}
		for _, path := range slices.Sorted(maps.Keys(c.texts)) {
			files.Set(txn, path, newText(txn, c.texts[path]))
		}
		for _, path := range slices.Sorted(maps.Keys(c.binaries)) {
			files.Set(txn, path, c.binaries[path])
		}
		for _, path := range slices.Sorted(maps.Keys(c.positions)) {
			diagram.Set(txn, path, c.positions[path].value())
		}
		for _, directory := range slices.Sorted(maps.Keys(c.packages)) {
			properties := map[string]any{}
			for key, value := range c.packages[directory] {
				properties[key] = value
			}
			packages.Set(txn, directory, properties)
		}
		for _, directory := range slices.Sorted(maps.Keys(c.directories)) {
			directories.Set(txn, directory, true)
		}
	})
	return doc.EncodeStateAsUpdate()
}

func newText(txn *crdt.Transaction, text string) *crdt.YText {
	result := crdt.NewTextPrelim()
	if text != "" {
		result.Insert(txn, 0, text, nil)
	}
	return result
}

func (p position) value() map[string]any {
	return map[string]any{"x": int64(p.x), "y": int64(p.y)}
}

// ---- as files, for Git ----

var targetKey = regexp.MustCompile(`^(target|dependency)\d+\.`)

// files returns the project as BlueJ keeps it, if it is in Java. The web app writes the arrows
// into package.bluej as well; BlueJ finds them again by itself.
func (c *content) files() map[string][]byte {
	files := maps.Clone(c.binaries)
	inside := map[string][]string{"": nil}
	for directory := range c.packages {
		inside[directory] = nil
	}
	for path, text := range c.texts {
		files[path] = []byte(text)
		if strings.HasSuffix(path, ".java") {
			directory := path[:strings.LastIndex(path, "/")+1]
			inside[directory] = append(inside[directory], path)
		}
	}
	if c.language == "python" {
		return files
	}
	for directory, paths := range inside {
		old := c.packages[directory]
		properties := map[string]string{}
		targets := map[string]string{} // name → "target1"
		for key, value := range old {
			if !targetKey.MatchString(key) {
				properties[key] = value
			} else if prefix, isName := strings.CutSuffix(key, ".name"); isName {
				targets[value] = prefix
			}
		}
		count := 0
		keep := func(from string) string {
			count++
			to := fmt.Sprintf("target%d", count)
			for key, value := range old {
				if rest, found := strings.CutPrefix(key, from+"."); found && from != "" {
					properties[to+"."+rest] = value
				}
			}
			return to
		}
		for _, name := range slices.Sorted(maps.Keys(targets)) {
			switch kind := old[targets[name]+".type"]; {
			case kind == "PackageTarget", kind == "ParentTarget", kind == "CssTarget", kind == "ReadmeTarget", !strings.HasSuffix(kind, "Target"):
				keep(targets[name])
			}
		}
		slices.Sort(paths)
		for _, path := range paths {
			name := strings.TrimSuffix(path[len(directory):], ".java")
			key := keep(targets[name])
			set := func(what, value string) {
				if _, has := properties[key+"."+what]; !has {
					properties[key+"."+what] = value
				}
			}
			at, placed := c.positions[path]
			if !placed {
				at = position{20, 20}
			}
			set("type", "ClassTarget")
			set("width", strconv.Itoa(max(80, 20+8*len(name))))
			set("height", "50")
			set("showInterface", "false")
			properties[key+".name"] = name
			properties[key+".x"] = strconv.Itoa(max(0, at.x))
			properties[key+".y"] = strconv.Itoa(max(0, at.y))
		}
		properties["package.numTargets"] = strconv.Itoa(count)
		properties["package.numDependencies"] = "0"
		properties["project.charset"] = "UTF-8"
		files[directory+"package.bluej"] = formatProperties(properties)
	}
	return files
}

// formatProperties writes Java's .properties format.
func formatProperties(properties map[string]string) []byte {
	var b strings.Builder
	b.WriteString("#BlueJ package file\n")
	for _, key := range slices.Sorted(maps.Keys(properties)) {
		escapeProperty(&b, key, true)
		b.WriteByte('=')
		escapeProperty(&b, properties[key], false)
		b.WriteByte('\n')
	}
	return []byte(b.String())
}

func escapeProperty(b *strings.Builder, text string, isKey bool) {
	for i, r := range text {
		switch {
		case r == ' ' && !isKey && i > 0:
			b.WriteByte(' ')
		case r == '\t':
			b.WriteString(`\t`)
		case r == '\n':
			b.WriteString(`\n`)
		case r == '\r':
			b.WriteString(`\r`)
		case r == '\f':
			b.WriteString(`\f`)
		case strings.ContainsRune(`\=:#! `, r):
			b.WriteByte('\\')
			b.WriteRune(r)
		case r < ' ' || r > '~':
			if r > 0xffff {
				r -= 0x10000
				fmt.Fprintf(b, `\u%04X\u%04X`, 0xd800+r>>10, 0xdc00+r&0x3ff)
			} else {
				fmt.Fprintf(b, `\u%04X`, r)
			}
		default:
			b.WriteRune(r)
		}
	}
}

// file returns a file so that two can be compared, "" if there is none.
func (c *content) file(path string) string {
	if text, isText := c.texts[path]; isText {
		return "t" + text
	}
	if data, isBinary := c.binaries[path]; isBinary {
		return "b" + string(data)
	}
	return ""
}

func (c *content) paths() iter.Seq[string] {
	return func(yield func(string) bool) {
		for path := range c.texts {
			if !yield(path) {
				return
			}
		}
		for path := range c.binaries {
			if !yield(path) {
				return
			}
		}
	}
}
