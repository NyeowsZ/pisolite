package session

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"sync"
	"sync/atomic"

	"github.com/pisolite/agent/internal/cloud"
	"github.com/pisolite/agent/internal/config"
	"github.com/pisolite/agent/internal/ipc"
	"github.com/pisolite/agent/internal/offline"
	"github.com/pisolite/agent/internal/timer"
)

const (
	ModePairing         = "PAIRING"
	ModeSelfTest        = "SELFTEST"
	ModeLocked          = "LOCKED"
	ModeActiveGuest     = "ACTIVE_GUEST"
	ModeActiveMember    = "ACTIVE_MEMBER"
	ModePaused          = "PAUSED"
	ModeMaintenance     = "MAINTENANCE"
	ModeOfflineUnlocked = "OFFLINE_UNLOCKED"
	ModeSlotBlocked     = "SLOT_BLOCKED"
	ModeErrorUnlocked   = "ERROR_UNLOCKED"
)

// IsLockedMode returns true if keyboard hooks & Ctrl+Alt+Del policies must be engaged.
func IsLockedMode(mode string) bool {
	return mode == ModeLocked || mode == ModePaused || mode == ModeSlotBlocked
}

// IsActiveSessionMode returns true if a customer or owner is actively using the PC.
func IsActiveSessionMode(mode string) bool {
	return mode == ModeActiveGuest ||
		mode == ModeActiveMember ||
		mode == ModeMaintenance ||
		mode == ModeOfflineUnlocked
}

// Coordinator is the single-owner state machine for the PisoLite Go Service.
type Coordinator struct {
	mu          sync.Mutex
	seq         atomic.Int64
	mode        string
	data        map[string]any
	isOnline    bool
	uiPID       int
	startedBy   string // "remote" | "recovery"
	unlockedVia string // "totp" | "challenge"

	Store        *config.Store
	CachedConfig config.CachedConfig
	Credentials  config.Credentials
	Verifier     *offline.Verifier
	Countdown    *timer.MonotonicCountdown
	Grace        *timer.GraceTimer
	IPC          *ipc.Server

	PendingMemberLogout *cloud.PendingMemberLogout
	LowTimePingSent     bool
	ActiveSessionID     string
	MemberUsername      string
	SignalVersions      cloud.SignalVersions

	OnPolicyChange func(locked bool)
}

func NewCoordinator(store *config.Store) *Coordinator {
	return &Coordinator{
		mode:      ModeLocked,
		data:      map[string]any{},
		Store:     store,
		Verifier:  offline.NewVerifier(nil),
		Countdown: timer.NewMonotonicCountdown(nil),
		Grace:     timer.NewGraceTimer(nil),
	}
}

// RandomHex returns n cryptographically random bytes encoded as lowercase hex.
func RandomHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func (c *Coordinator) Snapshot() ipc.StateSnapshot {
	c.mu.Lock()
	defer c.mu.Unlock()
	copied := make(map[string]any, len(c.data))
	for k, v := range c.data {
		copied[k] = v
	}
	return ipc.StateSnapshot{
		Mode: c.mode,
		Seq:  c.seq.Load(),
		Data: copied,
	}
}

// SetUIPID records the active pisolite-ui.exe PID and, if currently locked,
// pushes an updated LOCK_ENGAGE directive so the helper's focus guard targets it.
func (c *Coordinator) SetUIPID(pid int) {
	c.mu.Lock()
	c.uiPID = pid
	locked := IsLockedMode(c.mode)
	ipcSrv := c.IPC
	c.mu.Unlock()

	if locked && pid > 0 && ipcSrv != nil {
		ipcSrv.BroadcastHelper(ipc.HelperDirective{Type: "LOCK_ENGAGE", UIPID: pid})
	}
}

func (c *Coordinator) CurrentHelperDirective() ipc.HelperDirective {
	c.mu.Lock()
	locked := IsLockedMode(c.mode)
	pid := c.uiPID
	c.mu.Unlock()

	if locked {
		return ipc.HelperDirective{Type: "LOCK_ENGAGE", UIPID: pid}
	}
	return ipc.HelperDirective{Type: "LOCK_RELEASE"}
}

// Transition atomically updates mode, cancels grace if unlocking, toggles policies,
// notifies --helper, and broadcasts STATE_UPDATE to Tauri.
func (c *Coordinator) Transition(newMode string, data map[string]any) {
	c.mu.Lock()
	prevLocked := IsLockedMode(c.mode)
	nextLocked := IsLockedMode(newMode)
	if !nextLocked {
		c.Grace.Cancel()
	}
	c.mode = newMode
	if data == nil {
		data = map[string]any{}
	}
	if _, ok := data["shop_name"]; !ok && c.CachedConfig.ShopName != "" {
		data["shop_name"] = c.CachedConfig.ShopName
	}
	c.data = data
	seq := c.seq.Add(1)
	pid := c.uiPID
	onPolicy := c.OnPolicyChange
	ipcSrv := c.IPC
	c.mu.Unlock()

	if prevLocked != nextLocked && onPolicy != nil {
		onPolicy(nextLocked)
	}
	if ipcSrv != nil {
		if nextLocked {
			ipcSrv.BroadcastHelper(ipc.HelperDirective{Type: "LOCK_ENGAGE", UIPID: pid})
		} else {
			ipcSrv.BroadcastHelper(ipc.HelperDirective{Type: "LOCK_RELEASE"})
		}
		ipcSrv.BroadcastUI(ipc.Envelope{
			Type: "STATE_UPDATE",
			Seq:  seq,
			Mode: newMode,
			Data: data,
		})
	}
}

// HandleOfflineUnlock verifies TOTP, Challenge-Response, or Recovery Password offline.
// If the PC is not paired yet (no credentials), it unlocks immediately so the owner can fix network/setup.
func (c *Coordinator) HandleOfflineUnlock(method, code, challengeCode string) map[string]any {
	c.mu.Lock()
	secret := c.Credentials.OfflineOTPSecret
	pcID := c.Credentials.PCID
	recHash := c.CachedConfig.RecoveryPasswordHash
	pcLabel := c.CachedConfig.PCLabel
	c.mu.Unlock()

	if pcID == "" && secret == "" && !c.Store.HasCredentials() {
		c.mu.Lock()
		c.unlockedVia = "unpaired"
		c.mu.Unlock()
		c.Transition(ModeOfflineUnlocked, map[string]any{
			"pc_label":     "Unpaired PC",
			"unlocked_via": "unpaired",
		})
		return map[string]any{"ok": true}
	}

	var err error
	switch method {
	case "totp":
		err = c.Verifier.VerifyTOTP(secret, code)
	case "challenge":
		err = c.Verifier.VerifyChallenge(secret, challengeCode, code)
	case "recovery":
		err = c.Verifier.VerifyRecoveryPassword(recHash, code)
	default:
		return map[string]any{"ok": false, "code": "INVALID_METHOD", "message": "Unsupported unlock method"}
	}

	if err != nil {
		codeStr := "INVALID_CREDENTIALS"
		if err == offline.ErrRateLimited {
			codeStr = "RATE_LIMITED"
		}
		return map[string]any{"ok": false, "code": codeStr, "message": err.Error()}
	}

	if method == "recovery" {
		c.mu.Lock()
		c.startedBy = "recovery"
		c.mu.Unlock()
		c.Transition(ModeMaintenance, map[string]any{
			"pc_label":   pcLabel,
			"started_by": "recovery",
		})
	} else {
		c.mu.Lock()
		c.unlockedVia = method
		c.mu.Unlock()
		c.Transition(ModeOfflineUnlocked, map[string]any{
			"pc_label":     pcLabel,
			"unlocked_via": method,
		})
	}
	return map[string]any{"ok": true}
}

// HandleLocalLockNow locks the PC when in OFFLINE_UNLOCKED or MAINTENANCE.
func (c *Coordinator) HandleLocalLockNow(ctx context.Context, cloudClient *cloud.Client) map[string]any {
	c.mu.Lock()
	mode := c.mode
	startedBy := c.startedBy
	online := c.isOnline
	c.mu.Unlock()

	if mode != ModeOfflineUnlocked && mode != ModeMaintenance {
		return map[string]any{"ok": false, "code": "INVALID_STATE", "message": "Lock Now only allowed in OFFLINE_UNLOCKED or MAINTENANCE"}
	}
	if mode == ModeMaintenance && startedBy == "remote" && online && cloudClient != nil {
		_ = cloudClient.MaintenanceExit(ctx)
	}
	c.mu.Lock()
	unpaired := c.Credentials.PCID == "" && c.Credentials.OfflineOTPSecret == "" && !c.Store.HasCredentials()
	c.mu.Unlock()
	if unpaired {
		c.Transition(ModePairing, map[string]any{})
		return map[string]any{"ok": true}
	}
	c.TransitionLockedScreen(false)
	return map[string]any{"ok": true}
}

// TransitionLockedScreen transitions to LOCKED with current cached shop config.
func (c *Coordinator) TransitionLockedScreen(graceActive bool) {
	c.mu.Lock()
	cfg := c.CachedConfig
	online := c.isOnline
	c.mu.Unlock()

	c.Countdown.Stop()
	if graceActive {
		c.Grace.Start(cfg.GraceMinutes)
	} else {
		c.Grace.Cancel()
	}

	c.Transition(ModeLocked, map[string]any{
		"shop_name":            cfg.ShopName,
		"pc_label":             cfg.PCLabel,
		"rate_presets":         cfg.RatePresets,
		"has_wallpaper":        cfg.WallpaperURL != "",
		"wallpaper_rev":        cfg.WallpaperRev,
		"is_online":            online,
		"grace_cleanup_active": graceActive,
		"grace_minutes":        cfg.GraceMinutes,
	})
}

// Tick1s advances the active session countdown and grace timer by 1 second.
func (c *Coordinator) Tick1s() {
	c.mu.Lock()
	mode := c.mode
	alertMin := c.CachedConfig.LowTimeAlertMinutes
	if alertMin <= 0 {
		alertMin = 1
	}
	pingEnabled := c.CachedConfig.LowTimePingEnabled
	ipcSrv := c.IPC
	c.mu.Unlock()

	if mode == ModeActiveGuest || mode == ModeActiveMember {
		rem, active := c.Countdown.Remaining()
		if !active {
			return
		}
		if rem <= 0 {
			c.TransitionLockedScreen(true)
			return
		}
		lowAlert := rem <= int64(alertMin*60)
		triggerPing := false
		c.mu.Lock()
		if lowAlert && pingEnabled && !c.LowTimePingSent {
			c.LowTimePingSent = true
			triggerPing = true
		}
		c.mu.Unlock()

		if ipcSrv != nil {
			ipcSrv.BroadcastUI(ipc.Envelope{
				Type: "TIMER_TICK",
				Seq:  c.seq.Add(1),
				Data: map[string]any{
					"remaining_seconds": rem,
					"low_time_alert":    lowAlert,
					"trigger_ping":      triggerPing,
				},
			})
		}
		return
	}

	if mode == ModeLocked && c.Grace.CheckExpired() {
		if ipcSrv != nil {
			ipcSrv.BroadcastHelper(ipc.HelperDirective{Type: "RUN_SAFE_CLEANUP"})
		}
		c.TransitionLockedScreen(false)
	}
}
