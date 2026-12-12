package realtime

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"strconv"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"github.com/pisolite/agent/internal/cloud"
)

type phoenixMessage struct {
	Topic   string          `json:"topic"`
	Event   string          `json:"event"`
	Payload json.RawMessage `json:"payload"`
	Ref     string          `json:"ref"`
}

// Listener maintains a minimal Phoenix v1 WebSocket subscription to public.pc_signals.
type Listener struct {
	RealtimeURL string
	AnonKey     string
	PCID        string
	OnJoined    func()
	OnSignal    func(v cloud.SignalVersions)

	mu      sync.Mutex
	token   string
	conn    *websocket.Conn
	refSeq  int64
	topic   string
	writeMu sync.Mutex
}

func NewListener(realtimeURL, anonKey, pcID, accessToken string) *Listener {
	return &Listener{
		RealtimeURL: realtimeURL,
		AnonKey:     anonKey,
		PCID:        pcID,
		token:       accessToken,
		topic:       "realtime:public:pc_signals",
	}
}

func (l *Listener) nextRef() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.refSeq++
	return strconv.FormatInt(l.refSeq, 10)
}

// UpdateToken updates the in-memory JWT and pushes an access_token frame if connected.
func (l *Listener) UpdateToken(newToken string) error {
	l.mu.Lock()
	l.token = newToken
	conn := l.conn
	l.mu.Unlock()

	if conn == nil {
		return nil
	}
	return l.writeJSON(conn, map[string]any{
		"topic":   l.topic,
		"event":   "access_token",
		"payload": map[string]string{"access_token": newToken},
		"ref":     l.nextRef(),
	})
}

func (l *Listener) writeJSON(conn *websocket.Conn, v any) error {
	l.writeMu.Lock()
	defer l.writeMu.Unlock()
	_ = conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
	return conn.WriteJSON(v)
}

func (l *Listener) buildWSURL() string {
	u, err := url.Parse(l.RealtimeURL)
	if err != nil {
		return l.RealtimeURL
	}
	q := u.Query()
	if l.AnonKey != "" {
		q.Set("apikey", l.AnonKey)
	}
	q.Set("vsn", "1.0.0")
	u.RawQuery = q.Encode()
	return u.String()
}

// Run connects and reconnects with capped backoff (2s -> 5s -> 15s -> 30s) until ctx is cancelled.
func (l *Listener) Run(ctx context.Context) {
	backoffs := []time.Duration{2 * time.Second, 5 * time.Second, 15 * time.Second, 30 * time.Second}
	attempt := 0

	for {
		if ctx.Err() != nil {
			return
		}
		err := l.connectAndServe(ctx)
		if ctx.Err() != nil {
			return
		}
		if err == nil {
			attempt = 0
		}
		wait := backoffs[min(attempt, len(backoffs)-1)]
		attempt++
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
	}
}

func (l *Listener) connectAndServe(ctx context.Context) error {
	dialer := websocket.Dialer{HandshakeTimeout: 10 * time.Second}
	conn, _, err := dialer.DialContext(ctx, l.buildWSURL(), nil)
	if err != nil {
		return err
	}

	l.mu.Lock()
	l.conn = conn
	token := l.token
	l.mu.Unlock()

	defer func() {
		l.mu.Lock()
		if l.conn == conn {
			l.conn = nil
		}
		l.mu.Unlock()
		_ = conn.Close()
	}()

	joinRef := l.nextRef()
	joinFrame := map[string]any{
		"topic": l.topic,
		"event": "phx_join",
		"payload": map[string]any{
			"config": map[string]any{
				"postgres_changes": []map[string]any{
					{
						"event":  "UPDATE",
						"schema": "public",
						"table":  "pc_signals",
						"filter": fmt.Sprintf("pc_id=eq.%s", l.PCID),
					},
				},
			},
			"access_token": token,
		},
		"ref": joinRef,
	}
	if err := l.writeJSON(conn, joinFrame); err != nil {
		return err
	}

	hbCtx, hbCancel := context.WithCancel(ctx)
	defer hbCancel()

	go func() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-hbCtx.Done():
				return
			case <-ticker.C:
				_ = l.writeJSON(conn, map[string]any{
					"topic":   "phoenix",
					"event":   "heartbeat",
					"payload": map[string]any{},
					"ref":     l.nextRef(),
				})
			}
		}
	}()

	for {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		var msg phoenixMessage
		if err := conn.ReadJSON(&msg); err != nil {
			return err
		}
		switch msg.Event {
		case "phx_reply":
			if msg.Ref == joinRef && l.OnJoined != nil {
				var reply struct {
					Status string `json:"status"`
				}
				if json.Unmarshal(msg.Payload, &reply) == nil && reply.Status == "ok" {
					l.OnJoined()
				}
			}
		case "postgres_changes":
			var change struct {
				Data struct {
					Record cloud.SignalVersions `json:"record"`
				} `json:"data"`
			}
			if json.Unmarshal(msg.Payload, &change) == nil && l.OnSignal != nil {
				l.OnSignal(change.Data.Record)
			}
		}
	}
}
