package main

import (
	"net/http"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// live tells open browsers that something has changed for their user. It does
// not say what: they ask again, so all rights are checked in one place.
type live struct {
	mu      sync.Mutex
	clients map[string]map[chan struct{}]struct{} // by user
}

func newLive() *live { return &live{clients: map[string]map[chan struct{}]struct{}{}} }

func (l *live) notify(users ...string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, user := range users {
		for client := range l.clients[user] {
			select {
			case client <- struct{}{}:
			default: // it has not even asked since the last time
			}
		}
	}
}

func (l *live) add(user string) (chan struct{}, func()) {
	client := make(chan struct{}, 1)
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.clients[user] == nil {
		l.clients[user] = map[chan struct{}]struct{}{}
	}
	l.clients[user][client] = struct{}{}
	return client, func() {
		l.mu.Lock()
		defer l.mu.Unlock()
		delete(l.clients[user], client)
		if len(l.clients[user]) == 0 {
			delete(l.clients, user)
		}
	}
}

func (l *live) serve(s *Server) http.HandlerFunc {
	upgrader := websocket.Upgrader{ReadBufferSize: 512, WriteBufferSize: 512}
	return func(w http.ResponseWriter, r *http.Request) {
		user, err := s.userOf(r)
		if err == nil && (user == nil || user.Temporary) {
			err = errLogin
		}
		if err != nil {
			writeError(w, err)
			return
		}
		changed, remove := l.add(user.ID)
		defer remove()
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return // it has answered
		}
		defer conn.Close()
		// The browser only answers pings.
		const patience = 70 * time.Second
		gone := make(chan struct{})
		conn.SetReadLimit(1024)
		_ = conn.SetReadDeadline(time.Now().Add(patience))
		conn.SetPongHandler(func(string) error { return conn.SetReadDeadline(time.Now().Add(patience)) })
		go func() {
			defer close(gone)
			for {
				if _, _, err := conn.ReadMessage(); err != nil {
					return
				}
			}
		}()
		ping := time.NewTicker(30 * time.Second)
		defer ping.Stop()
		for {
			kind, data := websocket.PingMessage, []byte(nil)
			select {
			case <-gone:
				return
			case <-changed:
				kind, data = websocket.TextMessage, []byte("changed")
			case <-ping.C:
			}
			_ = conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
			if err := conn.WriteMessage(kind, data); err != nil {
				return
			}
		}
	}
}
