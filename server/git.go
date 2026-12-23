package main

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"path"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/go-git/go-git/v5"
	"github.com/go-git/go-git/v5/plumbing"
	"github.com/go-git/go-git/v5/plumbing/filemode"
	"github.com/go-git/go-git/v5/plumbing/object"
)

// Every project has a Git repository of its own with its earlier versions.
// It never holds a name of a person, only the number of the account.

const branch = plumbing.ReferenceName("refs/heads/main")

// version is a commit, as the history shows it.
type version struct {
	ID      string   `json:"id"`
	Time    int64    `json:"time"`
	Kind    string   `json:"kind"` // auto, saved, compiled, named, due, restored
	Label   string   `json:"label"`
	Authors []string `json:"authors"`
}

// repoLocks lets only one at a time write to a repository.
type repoLocks struct {
	mu    sync.Mutex
	locks map[string]*sync.Mutex
}

func (r *repoLocks) lock(id string) func() {
	r.mu.Lock()
	if r.locks == nil {
		r.locks = map[string]*sync.Mutex{}
	}
	lock := r.locks[id]
	if lock == nil {
		lock = new(sync.Mutex)
		r.locks[id] = lock
	}
	r.mu.Unlock()
	lock.Lock()
	return lock.Unlock
}

func (s *Server) repoPath(project string) string {
	return s.path("repos", project[:2], project+".git")
}

func (s *Server) removeRepo(project string) {
	defer s.repos.lock(project)()
	if err := os.RemoveAll(s.repoPath(project)); err != nil {
		log.Printf("removing a repository: %v", err)
	}
}

func openRepo(dir string) (*git.Repository, error) {
	repo, err := git.PlainOpen(dir)
	if !errors.Is(err, git.ErrRepositoryNotExists) {
		return repo, err
	}
	if repo, err = git.PlainInit(dir, true); err != nil {
		return nil, err
	}
	return repo, repo.Storer.SetReference(plumbing.NewSymbolicReference(plumbing.HEAD, branch))
}

func storeObject(repo *git.Repository, kind plumbing.ObjectType, write func(o plumbing.EncodedObject) error) (plumbing.Hash, error) {
	o := repo.Storer.NewEncodedObject()
	o.SetType(kind)
	if err := write(o); err != nil {
		return plumbing.ZeroHash, err
	}
	if repo.Storer.HasEncodedObject(o.Hash()) == nil {
		return o.Hash(), nil
	}
	return repo.Storer.SetEncodedObject(o)
}

func storeTree(repo *git.Repository, files map[string][]byte) (plumbing.Hash, error) {
	tree := object.Tree{}
	directories := map[string]map[string][]byte{}
	for name, data := range files {
		if directory, rest, nested := strings.Cut(name, "/"); nested {
			if directories[directory] == nil {
				directories[directory] = map[string][]byte{}
			}
			directories[directory][rest] = data
			continue
		}
		hash, err := storeObject(repo, plumbing.BlobObject, func(o plumbing.EncodedObject) error {
			w, err := o.Writer()
			if err != nil {
				return err
			}
			defer w.Close()
			_, err = w.Write(data)
			return err
		})
		if err != nil {
			return hash, err
		}
		tree.Entries = append(tree.Entries, object.TreeEntry{Name: name, Mode: filemode.Regular, Hash: hash})
	}
	for name, files := range directories {
		if _, isFile := files[""]; isFile {
			continue
		}
		hash, err := storeTree(repo, files)
		if err != nil {
			return hash, err
		}
		// Nobody has a file and a directory of the same name, except on purpose.
		tree.Entries = slices.DeleteFunc(tree.Entries, func(e object.TreeEntry) bool { return e.Name == name })
		tree.Entries = append(tree.Entries, object.TreeEntry{Name: name, Mode: filemode.Dir, Hash: hash})
	}
	// Git sorts a directory as if its name ended with a slash.
	sortKey := func(e object.TreeEntry) string {
		if e.Mode == filemode.Dir {
			return e.Name + "/"
		}
		return e.Name
	}
	slices.SortFunc(tree.Entries, func(a, b object.TreeEntry) int { return strings.Compare(sortKey(a), sortKey(b)) })
	return storeObject(repo, plumbing.TreeObject, tree.Encode)
}

const (
	kindTrailer   = "Brownie-Kind: "
	authorTrailer = "Brownie-Author: "
)

// commit saves the present state of a project. Without changes since the last
// commit it does nothing, unless it is about giving that state a name.
func (s *Server) commit(project, kind, label string) error {
	defer s.repos.lock(project)()
	var changed int64
	var owner string
	if err := s.db.QueryRow(`SELECT changed, owner_id FROM projects WHERE id = ?`, project).Scan(&changed, &owner); err != nil {
		return err
	}
	authors, err := strings1(s.db, `SELECT user_id FROM editors WHERE project_id = ? ORDER BY user_id = ? DESC, user_id`, project, owner)
	if err != nil {
		return err
	}
	content, err := s.rooms.content(project)
	if err != nil {
		return err
	}
	repo, err := openRepo(s.repoPath(project))
	if err != nil {
		return err
	}
	tree, err := storeTree(repo, content.files())
	if err != nil {
		return err
	}
	var parents []plumbing.Hash
	same := false
	if head, err := repo.Reference(branch, true); err == nil {
		parents = []plumbing.Hash{head.Hash()}
		last, err := repo.CommitObject(head.Hash())
		if err != nil {
			return err
		}
		same = last.TreeHash == tree
	} else if !errors.Is(err, plumbing.ErrReferenceNotFound) {
		return err
	}
	if !same || (kind != "auto" && kind != "saved" && kind != "compiled") {
		if len(authors) == 0 {
			authors = []string{owner}
		}
		label = strings.Join(strings.Fields(label), " ")
		subject := label
		if subject == "" {
			subject = map[string]string{"auto": "Automatisch gesichert", "saved": "Gespeichert", "compiled": "Übersetzt", "due": "Ende der Bearbeitungszeit", "restored": "Früherer Stand"}[kind]
		}
		message := subject + "\n\n" + kindTrailer + kind + "\n"
		for _, author := range authors {
			message += authorTrailer + author + "\n"
		}
		by := object.Signature{Name: authors[0], Email: authors[0] + "@brownie.invalid", When: time.Now()}
		commit := object.Commit{Author: by, Committer: by, Message: message, TreeHash: tree, ParentHashes: parents}
		hash, err := storeObject(repo, plumbing.CommitObject, commit.Encode)
		if err != nil {
			return err
		}
		if err := repo.Storer.SetReference(plumbing.NewHashReference(branch, hash)); err != nil {
			return err
		}
	}
	// What has been changed since we looked goes into the next one.
	return s.inTx(func(tx *sql.Tx) error {
		result, err := tx.Exec(`UPDATE projects SET dirty = 0 WHERE id = ? AND changed = ?`, project, changed)
		if err != nil {
			return err
		}
		if count, _ := result.RowsAffected(); count == 1 {
			_, err = tx.Exec(`DELETE FROM editors WHERE project_id = ?`, project)
		}
		return err
	})
}

func (s *Server) head(project string) (*git.Repository, *object.Commit, error) {
	repo, err := git.PlainOpen(s.repoPath(project))
	if errors.Is(err, git.ErrRepositoryNotExists) {
		return nil, nil, nil
	} else if err != nil {
		return nil, nil, err
	}
	reference, err := repo.Reference(branch, true)
	if errors.Is(err, plumbing.ErrReferenceNotFound) {
		return nil, nil, nil
	} else if err != nil {
		return nil, nil, err
	}
	commit, err := repo.CommitObject(reference.Hash())
	return repo, commit, err
}

const maxHistory = 300

func (s *Server) history(project string) ([]version, error) {
	versions := []version{}
	names := map[string]string{}
	_, commit, err := s.head(project)
	for commit != nil && err == nil && len(versions) < maxHistory {
		subject, body, _ := strings.Cut(commit.Message, "\n")
		v := version{ID: commit.Hash.String(), Time: commit.Author.When.UnixMilli(), Kind: "auto", Label: subject, Authors: []string{}}
		for line := range strings.Lines(body) {
			line = strings.TrimSpace(line)
			if kind, found := strings.CutPrefix(line, kindTrailer); found {
				v.Kind = kind
			} else if id, found := strings.CutPrefix(line, authorTrailer); found {
				if _, known := names[id]; !known {
					var name string
					if err := s.db.QueryRow(`SELECT name FROM users WHERE id = ?`, id).Scan(&name); err != nil && !errors.Is(err, sql.ErrNoRows) {
						return nil, err
					}
					names[id] = name
				}
				if names[id] != "" {
					v.Authors = append(v.Authors, names[id])
				}
			}
		}
		if v.Kind != "named" {
			v.Label = ""
		}
		versions = append(versions, v)
		if commit.NumParents() == 0 {
			break
		}
		commit, err = commit.Parent(0)
	}
	return versions, err
}

// filesAt returns the files of an earlier version.
func (s *Server) filesAt(project, id string) (map[string][]byte, error) {
	repo, _, err := s.head(project)
	if err != nil {
		return nil, err
	}
	if repo == nil || !plumbing.IsHash(id) {
		return nil, errNotFound
	}
	commit, err := repo.CommitObject(plumbing.NewHash(id))
	if errors.Is(err, plumbing.ErrObjectNotFound) {
		return nil, errNotFound
	} else if err != nil {
		return nil, err
	}
	iterator, err := commit.Files()
	if err != nil {
		return nil, err
	}
	files := map[string][]byte{}
	err = iterator.ForEach(func(file *object.File) error {
		reader, err := file.Reader()
		if err != nil {
			return err
		}
		defer reader.Close()
		files[path.Clean(file.Name)], err = io.ReadAll(reader)
		return err
	})
	return files, err
}

// How long somebody has to pause until a version is saved, and how long at
// most it takes while they go on.
var (
	savePause = 90 * time.Second
	saveLimit = 10 * time.Minute
)

func (s *Server) saveRegularly(ctx context.Context) {
	every(ctx, 10*time.Second, func() {
		projects, err := strings1(s.db, `SELECT id FROM projects WHERE dirty > 0 AND (changed < ? OR dirty < ?) LIMIT 200`,
			now()-savePause.Milliseconds(), now()-saveLimit.Milliseconds())
		if err != nil {
			log.Printf("saving versions: %v", err)
			return
		}
		for _, project := range projects {
			if ctx.Err() != nil {
				return
			}
			if err := s.commit(project, "auto", ""); err != nil && !errors.Is(err, sql.ErrNoRows) {
				log.Printf("saving a version of %s: %v", project, err)
			}
		}
	})
}

func (s *Server) historyRoutes() {
	s.handle("GET /api/projects/{id}/versions", loggedIn, func(c *call) (any, error) {
		if err := s.need(c, mayRead); err != nil {
			return nil, err
		}
		return s.history(c.PathValue("id"))
	})

	s.handle("GET /api/projects/{id}/versions/{version}", loggedIn, func(c *call) (any, error) {
		if err := s.need(c, mayRead); err != nil {
			return nil, err
		}
		return s.filesAt(c.PathValue("id"), c.PathValue("version"))
	})

	s.handle("POST /api/projects/{id}/versions", loggedIn, func(c *call) (any, error) {
		if err := s.need(c, mayWrite); err != nil {
			return nil, err
		}
		var in struct{ Kind, Label string }
		if err := c.read(&in); err != nil {
			return nil, err
		}
		if len(in.Label) > 400 || !slices.Contains([]string{"auto", "saved", "compiled", "named", "restored"}, in.Kind) || (in.Kind == "named" && strings.TrimSpace(in.Label) == "") {
			return nil, refuse(http.StatusBadRequest, "name-invalid")
		}
		return ok, s.commit(c.PathValue("id"), in.Kind, in.Label)
	})
}
