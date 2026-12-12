package ipc

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestIPCServerAuthStateAndWS(t *testing.T) {
	srv := NewServer("ui-secret-token", "helper-secret-token", ActionHandlers{
		GetState: func() StateSnapshot {
			return StateSnapshot{Mode: "LOCKED", Seq: 7, Data: map[string]any{"pc_label": "PC-01"}}
		},
		OnHelperConnect: func() HelperDirective {
			return HelperDirective{Type: "LOCK_ENGAGE", UIPID: 1234}
		},
		LocalLockNow: func() map[string]any {
			return map[string]any{"ok": true}
		},
	})

	port, err := srv.Start()
	if err != nil {
		t.Fatalf("Start failed: %v", err)
	}
	defer func() { _ = srv.Shutdown(context.Background()) }()

	base := fmt.Sprintf("http://127.0.0.1:%d", port)

	// Unauthenticated request -> 401
	resp, err := http.Get(base + "/ipc/state")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401, got %d", resp.StatusCode)
	}

	// Authenticated GET /ipc/state
	req, _ := http.NewRequest(http.MethodGet, base+"/ipc/state", nil)
	req.Header.Set("Authorization", "Bearer ui-secret-token")
	resp, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", resp.StatusCode)
	}
	var snap StateSnapshot
	if err := json.NewDecoder(resp.Body).Decode(&snap); err != nil {
		t.Fatal(err)
	}
	if snap.Mode != "LOCKED" || snap.Seq != 7 {
		t.Fatalf("unexpected snapshot: %+v", snap)
	}

	// Helper WS receives immediate LOCK_ENGAGE on connect
	wsURL := fmt.Sprintf("ws://127.0.0.1:%d/ipc/helper/ws?token=helper-secret-token", port)
	conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("helper ws dial failed: %v", err)
	}
	defer conn.Close()
	_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	var dir HelperDirective
	if err := conn.ReadJSON(&dir); err != nil {
		t.Fatalf("helper ws read failed: %v", err)
	}
	if dir.Type != "LOCK_ENGAGE" || dir.UIPID != 1234 {
		t.Fatalf("unexpected helper directive: %+v", dir)
	}
}
