package session

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/pisolite/agent/internal/cloud"
	"github.com/pisolite/agent/internal/config"
)

func TestSyncEngineReconnectGuardAndOfflineMemberLogout(t *testing.T) {
	store := config.NewStore(t.TempDir())
	coord := NewCoordinator(store)
	coord.CachedConfig = config.CachedConfig{PCLabel: "PC-01", GraceMinutes: 5}
	eng := NewSyncEngine(coord, "http://127.0.0.1:0")

	// 1. OFFLINE_UNLOCKED must NOT be re-locked when cloud returns session == nil
	coord.Transition(ModeOfflineUnlocked, map[string]any{"pc_label": "PC-01", "unlocked_via": "totp"})
	eng.applySessionSnapshot(false, nil)
	if coord.Snapshot().Mode != ModeOfflineUnlocked {
		t.Fatalf("expected OFFLINE_UNLOCKED preserved on nil snapshot, got %s", coord.Snapshot().Mode)
	}

	// 2. Active member session -> offline logout queues pending_member_logout & locks immediately
	eng.applySessionSnapshot(false, &cloud.SessionSnapshot{
		SessionID:        "sess-99",
		SessionType:      "member",
		Status:           "active",
		RemainingSeconds: 600,
		MemberUsername:   "juan",
	})
	if coord.Snapshot().Mode != ModeActiveMember {
		t.Fatalf("expected ACTIVE_MEMBER, got %s", coord.Snapshot().Mode)
	}

	res := eng.RelayMemberLogout(context.Background())
	if res["ok"] != true {
		t.Fatalf("expected offline logout ok, got %+v", res)
	}
	if coord.Snapshot().Mode != ModeLocked {
		t.Fatalf("expected LOCKED after member logout, got %s", coord.Snapshot().Mode)
	}
	if coord.PendingMemberLogout == nil || coord.PendingMemberLogout.SessionID != "sess-99" {
		t.Fatalf("expected pending_member_logout queued, got %+v", coord.PendingMemberLogout)
	}
}

func TestSyncEngineMemberLoginBanAndTransferErrors(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/pc/member/login":
			w.WriteHeader(http.StatusForbidden)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code":            "ACCOUNT_BANNED",
				"message":         "Account suspended",
				"reason":          "Unpaid balance",
				"balance_seconds": 3600,
			})
		}
	}))
	defer srv.Close()

	coord := NewCoordinator(config.NewStore(t.TempDir()))
	eng := NewSyncEngine(coord, srv.URL)
	eng.newAuthenticatedClient(config.Credentials{PCID: "pc-1", DeviceSecret: "sec-1", APIBaseURL: srv.URL})

	res := eng.RelayMemberLogin(context.Background(), "banneduser", "1234")
	if res["ok"] != false || res["code"] != "ACCOUNT_BANNED" || res["reason"] != "Unpaid balance" {
		t.Fatalf("expected structured ACCOUNT_BANNED payload, got %+v", res)
	}
}

func TestSyncEngineUnlinkExitsOnlineLifecycleImmediately(t *testing.T) {
	handshakeDone := make(chan struct{}, 1)
	pairInitCalled := make(chan struct{}, 1)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/pc/handshake":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"is_maintenance":  false,
				"signal_versions": map[string]int64{"session": 1, "command": 1, "config": 1},
			})
			select {
			case handshakeDone <- struct{}{}:
			default:
			}
		case "/api/pc/config":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"pc_label":      "PC-01",
				"grace_minutes": 5,
			})
		case "/api/pc/commands":
			w.WriteHeader(http.StatusUnauthorized)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code":    "DEVICE_UNLINKED",
				"message": "This PC has been unlinked",
			})
		case "/api/pc/pair/init":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"pair_code":    "NEW-1234",
				"claim_secret": "claim-sec",
				"qr_payload":   "pisolite://pair/NEW-1234",
				"expires_at":   time.Now().Add(10 * time.Minute).UTC().Format(time.RFC3339),
			})
			select {
			case pairInitCalled <- struct{}{}:
			default:
			}
		case "/api/pc/pair/status":
			_ = json.NewEncoder(w).Encode(map[string]any{"status": "pending"})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	store := config.NewStore(t.TempDir())
	if err := store.SaveCredentials(config.Credentials{
		PCID:         "pc-1",
		DeviceSecret: "sec-1",
		APIBaseURL:   srv.URL,
	}); err != nil {
		t.Fatalf("save creds: %v", err)
	}

	coord := NewCoordinator(store)
	eng := NewSyncEngine(coord, srv.URL)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	eng.Start(ctx)

	select {
	case <-handshakeDone:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for initial handshake")
	}

	// Simulate a realtime "command" signal arriving while runOnlineLifecycle is sleeping on the 30s heartbeat ticker.
	_, _ = eng.Client().GetCommands(ctx)

	select {
	case <-pairInitCalled:
	case <-time.After(2 * time.Second):
		t.Fatal("expected runLoop to immediately re-enter pairing and call /api/pc/pair-init after DEVICE_UNLINKED")
	}

	// Give Transition a moment to commit the pair_code payload.
	deadline := time.Now().Add(1 * time.Second)
	for time.Now().Before(deadline) {
		snap := coord.Snapshot()
		if data, ok := snap.Data.(map[string]any); ok && snap.Mode == ModePairing && data["pair_code"] == "NEW-1234" {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	snap := coord.Snapshot()
	t.Fatalf("expected PAIRING with pair_code NEW-1234, got mode=%s data=%+v", snap.Mode, snap.Data)
}
