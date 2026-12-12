package realtime

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/pisolite/agent/internal/cloud"
)

func TestListenerJoinAndSignalDispatch(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(r *http.Request) bool { return true }}
	joinedCh := make(chan struct{}, 1)
	signalCh := make(chan cloud.SignalVersions, 1)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()

		var msg phoenixMessage
		if err := conn.ReadJSON(&msg); err != nil {
			return
		}
		if msg.Event == "phx_join" {
			_ = conn.WriteJSON(map[string]any{
				"topic":   msg.Topic,
				"event":   "phx_reply",
				"payload": map[string]any{"status": "ok"},
				"ref":     msg.Ref,
			})
			// Emit a postgres_changes signal
			payload, _ := json.Marshal(map[string]any{
				"data": map[string]any{
					"record": map[string]any{
						"session_ver": 4,
						"config_ver":  2,
						"command_ver": 1,
					},
				},
			})
			_ = conn.WriteJSON(phoenixMessage{
				Topic:   msg.Topic,
				Event:   "postgres_changes",
				Payload: payload,
				Ref:     "2",
			})
		}
		time.Sleep(200 * time.Millisecond)
	}))
	defer srv.Close()

	wsURL := "ws" + strings.TrimPrefix(srv.URL, "http")
	listener := NewListener(wsURL, "anon-key", "pc-1", "jwt-token")
	listener.OnJoined = func() { joinedCh <- struct{}{} }
	listener.OnSignal = func(v cloud.SignalVersions) { signalCh <- v }

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	go listener.Run(ctx)

	select {
	case <-joinedCh:
	case <-ctx.Done():
		t.Fatal("timed out waiting for phx_join ok")
	}

	select {
	case sig := <-signalCh:
		if sig.SessionVer != 4 || sig.ConfigVer != 2 || sig.CommandVer != 1 {
			t.Fatalf("unexpected signal versions: %+v", sig)
		}
	case <-ctx.Done():
		t.Fatal("timed out waiting for signal")
	}
}
