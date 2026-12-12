package session

import (
	"context"
	"testing"
	"time"

	"github.com/pisolite/agent/internal/config"
	"github.com/pisolite/agent/internal/offline"
	"github.com/pisolite/agent/internal/timer"
	"golang.org/x/crypto/bcrypt"
)

func TestCoordinatorOfflineUnlockAndLockNow(t *testing.T) {
	store := config.NewStore(t.TempDir())
	coord := NewCoordinator(store)

	secret := "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
	hash, _ := bcrypt.GenerateFromPassword([]byte("owner-recovery"), bcrypt.MinCost)

	now := time.Unix(1_700_000_000, 0)
	coord.Verifier = offline.NewVerifier(func() time.Time { return now })
	coord.Credentials = config.Credentials{OfflineOTPSecret: secret}
	coord.CachedConfig = config.CachedConfig{
		ShopName:             "Demo Shop",
		PCLabel:              "PC-01",
		RecoveryPasswordHash: string(hash),
		GraceMinutes:         5,
	}

	var policyStates []bool
	coord.OnPolicyChange = func(locked bool) {
		policyStates = append(policyStates, locked)
	}

	// Lock Now must fail while already LOCKED
	res := coord.HandleLocalLockNow(context.Background(), nil)
	if res["ok"] != false || res["code"] != "INVALID_STATE" {
		t.Fatalf("expected INVALID_STATE, got %+v", res)
	}

	// Unlock via TOTP -> OFFLINE_UNLOCKED
	totp, _ := offline.GenerateTOTP(secret, now.Unix())
	res = coord.HandleOfflineUnlock("totp", totp, "")
	if res["ok"] != true {
		t.Fatalf("expected TOTP unlock ok, got %+v", res)
	}
	if snap := coord.Snapshot(); snap.Mode != ModeOfflineUnlocked {
		t.Fatalf("expected OFFLINE_UNLOCKED, got %s", snap.Mode)
	}

	// Lock Now succeeds -> LOCKED
	res = coord.HandleLocalLockNow(context.Background(), nil)
	if res["ok"] != true {
		t.Fatalf("expected Lock Now ok, got %+v", res)
	}
	if snap := coord.Snapshot(); snap.Mode != ModeLocked {
		t.Fatalf("expected LOCKED, got %s", snap.Mode)
	}
	if len(policyStates) != 2 || policyStates[0] != false || policyStates[1] != true {
		t.Fatalf("unexpected policy transitions: %+v", policyStates)
	}
}

func TestCoordinatorCountdownExpiryTriggersGrace(t *testing.T) {
	var tick uint64 = 1_000
	coord := NewCoordinator(config.NewStore(t.TempDir()))
	coord.Countdown = timer.NewMonotonicCountdown(func() uint64 { return tick })
	coord.Grace = timer.NewGraceTimer(func() uint64 { return tick })
	coord.CachedConfig = config.CachedConfig{PCLabel: "PC-01", GraceMinutes: 5}

	coord.Countdown.Set(2)
	coord.Transition(ModeActiveGuest, map[string]any{"pc_label": "PC-01"})

	// Advance 2s -> expires into LOCKED with grace active
	tick += 2_000
	coord.Tick1s()

	snap := coord.Snapshot()
	if snap.Mode != ModeLocked {
		t.Fatalf("expected LOCKED on expiry, got %s", snap.Mode)
	}
	if !coord.Grace.IsActive() {
		t.Fatal("expected grace timer active after natural expiry")
	}
}
