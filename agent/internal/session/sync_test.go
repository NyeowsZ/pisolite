package session

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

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
