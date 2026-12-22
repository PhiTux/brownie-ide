package main

import (
	"context"
	"database/sql"
	"errors"
	"log"
	"net/http"
	"slices"
	"sync"
	"time"

	"github.com/reearth/ygo/crdt"
	"github.com/reearth/ygo/provider/websocket"
)

// A project may hold JARs and pictures, but it has to stay in the memory of
// the browser and of this server.
const maxProjectSize = 48 << 20

// rooms are the projects that somebody has open. Everybody in a room gets the
// changes of the others at once.
type rooms struct {
	s  *Server
	ws *websocket.Server

	mu    sync.Mutex
	conns map[*conn]struct{}
}

type conn struct {
	project, user string
	token         []byte
	level         access
	close         context.CancelCauseFunc
}

// closed ends a connection with a code that the web app understands. 4400 to
// 4499 are final, after others it connects again.
type closed struct {
	code   int
	reason string
}

func (c closed) Error() string            { return c.reason }
func (c closed) CloseCode() (int, string) { return c.code, c.reason }

var (
	closedDenied  = closed{4403, "denied"}
	closedChanged = closed{4000, "changed"}
)

type connKey struct{}

func newRooms(s *Server) *rooms {
	r := &rooms{s: s, conns: map[*conn]struct{}{}}
	r.ws = websocket.NewServerWithPersistence(store{s})
	r.ws.Authorize = func(request *http.Request) (websocket.ConnectionConfig, bool) {
		c, _ := request.Context().Value(connKey{}).(*conn)
		if c == nil {
			return websocket.ConnectionConfig{}, false
		}
		return websocket.ConnectionConfig{ReadOnly: c.level < mayWrite, Identity: c}, true
	}
	r.ws.OnPeerUpdate = r.onUpdate
	r.ws.RoomIdleTimeout = 30 * time.Second
	r.ws.MaxResidentRooms = 100
	r.ws.PersistCoalesceWindow = 700 * time.Millisecond
	r.ws.PersistCoalesceMaxWait = 3 * time.Second
	r.ws.MaxMessageBytes = maxProjectSize + 1<<20
	r.ws.MaxPeersPerRoom = 50
	r.ws.MaxAwarenessBytesPerRoom = 1 << 20
	r.ws.MaxAwarenessClientsPerRoom = 1000
	r.ws.CompactEvery = 200
	return r
}

func (r *rooms) shutdown(ctx context.Context) {
	if err := r.ws.Shutdown(ctx); err != nil {
		log.Printf("closing the rooms: %v", err)
	}
}

// ServeHTTP connects the browser to the room of a project.
func (r *rooms) ServeHTTP(w http.ResponseWriter, request *http.Request) {
	user, err := r.s.userOf(request)
	if err == nil && (user == nil || user.Temporary) {
		err = errLogin
	}
	if err != nil {
		writeError(w, err)
		return
	}
	ctx, cancel := context.WithCancelCause(request.Context())
	defer cancel(nil)
	c := &conn{project: request.PathValue("room"), user: user.ID, token: tokenOf(request), close: cancel}
	// First into the list, then the check: so a right that is taken away
	// meanwhile is not missed.
	r.mu.Lock()
	r.conns[c] = struct{}{}
	r.mu.Unlock()
	defer func() {
		r.mu.Lock()
		delete(r.conns, c)
		r.mu.Unlock()
	}()
	level, err := r.s.accessTo(c.project, user)
	if err == nil && level == mayNothing {
		err = errNotFound
	}
	if err != nil {
		writeError(w, err)
		return
	}
	r.mu.Lock()
	c.level = level
	r.mu.Unlock()
	// The owner sees who is there.
	if owner, _, err := r.s.ownerOf(c.project); err == nil && owner != user.ID {
		r.s.live.notify(owner)
		defer func() {
			r.mu.Lock()
			delete(r.conns, c)
			r.mu.Unlock()
			r.s.live.notify(owner)
		}()
	}
	r.ws.ServeHTTP(w, request.WithContext(context.WithValue(ctx, connKey{}, c)))
}

type presence struct{ project, user string }

// present returns who has which project open.
func (r *rooms) present() []presence {
	r.mu.Lock()
	defer r.mu.Unlock()
	var all []presence
	for c := range r.conns {
		if at := (presence{c.project, c.user}); c.level > mayNothing && !slices.Contains(all, at) {
			all = append(all, at)
		}
	}
	return all
}

// recheck ends every connection whose rights have changed.
func (r *rooms) recheck() {
	r.mu.Lock()
	conns := make(map[*conn]access, len(r.conns))
	for c := range r.conns {
		if c.level != mayNothing { // else it is about to be checked
			conns[c] = c.level
		}
	}
	r.mu.Unlock()
	for c, had := range conns {
		level, err := r.levelOf(c)
		switch {
		case err != nil:
			log.Printf("checking a connection: %v", err)
		case level == mayNothing:
			c.close(closedDenied)
		case level != had:
			c.close(closedChanged)
		}
	}
}

func (r *rooms) levelOf(c *conn) (access, error) {
	var count int
	if err := r.s.db.QueryRow(`SELECT count(*) FROM sessions WHERE token = ?`, c.token).Scan(&count); err != nil || count == 0 {
		return mayNothing, err
	}
	user, err := r.s.user(c.user)
	if errors.Is(err, sql.ErrNoRows) {
		return mayNothing, nil
	}
	if err != nil || user.Disabled || user.Temporary {
		return mayNothing, err
	}
	level, err := r.s.accessTo(c.project, user)
	if errors.Is(err, sql.ErrNoRows) {
		return mayNothing, nil
	}
	return level, err
}

func (r *rooms) onUpdate(info websocket.PeerUpdateInfo, apply func() error) error {
	c := info.Identity.(*conn)
	// A browser that connects sends all it knows, which is no change.
	if known, err := crdt.DocContainsUpdateV1(info.Doc, info.Update); err == nil && known {
		return apply()
	}
	var size int64
	if err := r.s.db.QueryRow(`SELECT size FROM projects WHERE id = ?`, c.project).Scan(&size); err != nil {
		return err
	}
	if size+int64(len(info.Update)) > maxProjectSize {
		return &websocket.PeerClose{Code: 4413, Reason: "too-large"}
	}
	if _, err := r.s.db.Exec(`INSERT OR IGNORE INTO editors (project_id, user_id) SELECT ?1, ?2 WHERE NOT EXISTS (SELECT 1 FROM editors WHERE project_id = ?1 AND user_id = ?2)`, c.project, c.user); err != nil {
		return err
	}
	return apply()
}

// change edits a project on the server. Who has it open sees that at once.
func (r *rooms) change(project string, fn func(doc *crdt.Doc, transact func(func(*crdt.Transaction)))) error {
	err := r.ws.Apply(context.Background(), project, fn)
	if errors.Is(err, websocket.ErrNoChanges) {
		return nil
	}
	return err
}

// state returns the Yjs document of a project as one update.
func (r *rooms) state(project string) ([]byte, error) {
	if doc := r.ws.GetDoc(project); doc != nil {
		return doc.EncodeStateAsUpdate(), nil
	}
	return store{r.s}.LoadDoc(project)
}

func (r *rooms) content(project string) (*content, error) {
	state, err := r.state(project)
	if err != nil {
		return nil, err
	}
	return contentOf(state)
}

// store keeps the documents in the database.
type store struct{ s *Server }

func (p store) LoadDoc(project string) ([]byte, error) {
	updates, err := list(p.s.db, func(row *sql.Rows, data *[]byte) error { return row.Scan(data) }, `SELECT data FROM updates WHERE project_id = ? ORDER BY id`, project)
	if err != nil || len(updates) == 0 {
		return nil, err
	}
	if len(updates) == 1 {
		return updates[0], nil
	}
	return crdt.MergeUpdatesV1(updates...)
}

func (p store) StoreUpdate(project string, update []byte) error {
	return p.s.inTx(func(tx *sql.Tx) error {
		result, err := tx.Exec(`UPDATE projects SET changed = ?1, size = size + ?2, dirty = CASE dirty WHEN 0 THEN ?1 ELSE dirty END WHERE id = ?3`, now(), len(update), project)
		if err != nil {
			return err
		}
		if count, _ := result.RowsAffected(); count == 0 {
			return nil // deleted meanwhile
		}
		_, err = tx.Exec(`INSERT INTO updates (project_id, data) VALUES (?, ?)`, project, update)
		return err
	})
}

// Compact makes one update of many, without what has been deleted since.
func (p store) Compact(_ context.Context, project string) error {
	var last, count int64
	if err := p.s.db.QueryRow(`SELECT coalesce(max(id), 0), count(*) FROM updates WHERE project_id = ?`, project).Scan(&last, &count); err != nil || count < 20 {
		return err
	}
	updates, err := list(p.s.db, func(row *sql.Rows, data *[]byte) error { return row.Scan(data) }, `SELECT data FROM updates WHERE project_id = ? AND id <= ? ORDER BY id`, project, last)
	if err != nil {
		return err
	}
	merged, err := crdt.MergeUpdatesV1(updates...)
	if err != nil {
		return err
	}
	doc, err := openState(merged)
	if err != nil {
		return err
	}
	if !incomplete(doc) {
		merged = doc.EncodeStateAsUpdate()
	}
	return p.s.inTx(func(tx *sql.Tx) error {
		if _, err := tx.Exec(`DELETE FROM updates WHERE project_id = ? AND id < ?`, project, last); err != nil {
			return err
		}
		if _, err := tx.Exec(`UPDATE updates SET data = ? WHERE id = ?`, merged, last); err != nil {
			return err
		}
		_, err := tx.Exec(`UPDATE projects SET size = (SELECT coalesce(sum(length(data)), 0) FROM updates WHERE project_id = ?1) WHERE id = ?1`, project)
		return err
	})
}
