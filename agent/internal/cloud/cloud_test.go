package cloud

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCloudClientHandshakeAndGlobalErrors(t *testing.T) {
	unlinkedTriggered := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/pc/handshake":
			if r.Header.Get("X-PC-ID") != "pc-1" || r.Header.Get("X-Device-Secret") != "sec-1" {
				w.WriteHeader(http.StatusUnauthorized)
				_ = json.NewEncoder(w).Encode(map[string]any{"code": "DEVICE_UNLINKED", "message": "unlinked"})
				return
			}
			_ = json.NewEncoder(w).Encode(HandshakeResponse{
				PCID:           "pc-1",
				PCLabel:        "PC-01",
				RealtimeToken:  "jwt-123",
				SignalVersions: SignalVersions{SessionVer: 2, ConfigVer: 3, CommandVer: 1},
			})
		case "/api/pc/heartbeat":
			w.WriteHeader(http.StatusForbidden)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code":           "SLOT_CAP_REACHED",
				"message":        "slot full",
				"active_count":   10,
				"max_active_pcs": 10,
			})
		}
	}))
	defer srv.Close()

	c := NewClient(srv.URL, "pc-1", "sec-1")
	c.OnUnlinked = func() { unlinkedTriggered = true }

	res, err := c.Handshake(context.Background(), HandshakeRequest{BootID: "boot-1"})
	if err != nil {
		t.Fatalf("Handshake failed: %v", err)
	}
	if res.PCLabel != "PC-01" || res.SignalVersions.ConfigVer != 3 {
		t.Fatalf("unexpected handshake response: %+v", res)
	}

	// Test 403 SLOT_CAP_REACHED
	_, err = c.Heartbeat(context.Background(), HeartbeatRequest{})
	if !errors.Is(err, ErrSlotCapReached) {
		t.Fatalf("expected ErrSlotCapReached, got %v", err)
	}

	// Test global 401 DEVICE_UNLINKED callback
	c.DeviceSecret = "wrong"
	_, err = c.Handshake(context.Background(), HandshakeRequest{BootID: "boot-1"})
	if !errors.Is(err, ErrDeviceUnlinked) {
		t.Fatalf("expected ErrDeviceUnlinked, got %v", err)
	}
	if !unlinkedTriggered {
		t.Fatal("expected OnUnlinked callback to fire")
	}
}

func TestCloudClientNestedErrorEnvelopeUnlinked(t *testing.T) {
	unlinkedTriggered := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"error": map[string]any{
				"code":    "DEVICE_UNLINKED",
				"message": "This PC has been unlinked",
			},
		})
	}))
	defer srv.Close()

	c := NewClient(srv.URL, "pc-1", "sec-1")
	c.OnUnlinked = func() { unlinkedTriggered = true }

	_, err := c.GetCommands(context.Background())
	if !errors.Is(err, ErrDeviceUnlinked) {
		t.Fatalf("expected ErrDeviceUnlinked for nested error envelope, got %v", err)
	}
	if !unlinkedTriggered {
		t.Fatal("expected OnUnlinked callback to fire for nested error envelope")
	}
}

func TestSessionSnapshotUnmarshalBothFormats(t *testing.T) {
	// Canonical API format: {id, type}
	var canonical SessionSnapshot
	if err := json.Unmarshal([]byte(`{"id":"sess-1","type":"member","status":"active","remaining_seconds":1200,"member_username":"alice"}`), &canonical); err != nil {
		t.Fatalf("unmarshal canonical failed: %v", err)
	}
	if canonical.SessionID != "sess-1" || canonical.SessionType != "member" || canonical.MemberUsername != "alice" {
		t.Fatalf("unexpected canonical snapshot: %+v", canonical)
	}

	// Legacy/internal format: {session_id, session_type}
	var legacy SessionSnapshot
	if err := json.Unmarshal([]byte(`{"session_id":"sess-2","session_type":"guest","status":"active","remaining_seconds":600}`), &legacy); err != nil {
		t.Fatalf("unmarshal legacy failed: %v", err)
	}
	if legacy.SessionID != "sess-2" || legacy.SessionType != "guest" {
		t.Fatalf("unexpected legacy snapshot: %+v", legacy)
	}
}
