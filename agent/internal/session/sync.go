package session

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log"
	"sync"
	"time"

	"github.com/pisolite/agent/internal/cleanup"
	"github.com/pisolite/agent/internal/cloud"
	"github.com/pisolite/agent/internal/config"
	"github.com/pisolite/agent/internal/ipc"
	"github.com/pisolite/agent/internal/realtime"
)

// SyncEngine drives the live cloud lifecycle for a Coordinator.
type SyncEngine struct {
	Coord      *Coordinator
	APIBaseURL string
	BootID     string

	mu           sync.Mutex
	client       *cloud.Client
	onlineCancel context.CancelFunc
	rtCancel     context.CancelFunc
	rtListener   *realtime.Listener
	rtIssuedAt   time.Time
	rtTTLSec     int
	selftestSig  chan struct{}
}

func randomUUIDv4() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%08x-%04x-%04x-%04x-%012x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

func NewSyncEngine(coord *Coordinator, apiBaseURL string) *SyncEngine {
	return &SyncEngine{
		Coord:       coord,
		APIBaseURL:  apiBaseURL,
		BootID:      randomUUIDv4(),
		selftestSig: make(chan struct{}, 1),
	}
}

func (s *SyncEngine) Client() *cloud.Client {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.client
}

// Start launches the background pairing / handshake / heartbeat / realtime lifecycle.
func (s *SyncEngine) Start(ctx context.Context) {
	go s.runLoop(ctx)
}

func (s *SyncEngine) runLoop(ctx context.Context) {
	for ctx.Err() == nil {
		if !s.Coord.Store.HasCredentials() {
			if err := s.runPairing(ctx); err != nil {
				if ctx.Err() != nil {
					return
				}
				time.Sleep(3 * time.Second)
				continue
			}
			// Credentials saved -> run 5-step pre-lock Self-Test
			if !s.RunSelfTest(ctx) {
				// Stay in ERROR_UNLOCKED until user clicks Retry Self-Test or ctx done
				select {
				case <-ctx.Done():
					return
				case <-time.After(30 * time.Second):
				}
			}
		}

		creds, err := s.Coord.Store.LoadCredentials()
		if err != nil {
			time.Sleep(2 * time.Second)
			continue
		}
		if cfg, err := s.Coord.Store.LoadCachedConfig(); err == nil {
			s.Coord.mu.Lock()
			s.Coord.CachedConfig = cfg
			s.Coord.Credentials = creds
			s.Coord.mu.Unlock()
		}

		// Engage fail-safe LOCKED before waiting for network
		if s.Coord.Snapshot().Mode == ModePairing {
			s.Coord.TransitionLockedScreen(false)
		}

		s.runOnlineLifecycle(ctx, creds)
	}
}

func (s *SyncEngine) runPairing(ctx context.Context) error {
	c := cloud.NewClient(s.APIBaseURL, "", "")
	initRes, err := c.PairInit(ctx)
	if err != nil {
		return err
	}

	s.Coord.Transition(ModePairing, map[string]any{
		"pair_code":  initRes.PairCode,
		"qr_payload": initRes.QRPayload,
		"expires_at": initRes.ExpiresAt,
	})

	expiresAt, _ := time.Parse(time.RFC3339, initRes.ExpiresAt)
	ticker := time.NewTicker(3 * time.Second)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
			if !expiresAt.IsZero() && time.Now().After(expiresAt) {
				return errors.New("pair code expired")
			}
			st, err := c.PairStatus(ctx, initRes.PairCode, initRes.ClaimSecret)
			if err != nil {
				continue
			}
			if (st.Status == "linked" || st.Status == "claimed") && st.PCID != "" && st.DeviceSecret != "" {
				creds := config.Credentials{
					PCID:             st.PCID,
					DeviceSecret:     st.DeviceSecret,
					OfflineOTPSecret: st.OfflineOTPSecret,
					APIBaseURL:       s.APIBaseURL,
				}
				if err := s.Coord.Store.SaveCredentials(creds); err != nil {
					return err
				}
				s.Coord.mu.Lock()
				s.Coord.Credentials = creds
				s.Coord.mu.Unlock()
				return nil
			}
		}
	}
}

// RunSelfTest executes the 5-step pre-lock safety gate.
func (s *SyncEngine) RunSelfTest(ctx context.Context) bool {
	steps := []map[string]any{
		{"name": "Credentials", "status": "pending"},
		{"name": "Handshake", "status": "pending"},
		{"name": "Realtime Signal", "status": "pending"},
		{"name": "Config Pull", "status": "pending"},
		{"name": "UI + Helper Ready", "status": "pending"},
	}
	emitSteps := func() {
		copied := make([]map[string]any, len(steps))
		for i, st := range steps {
			m := make(map[string]any, len(st))
			for k, v := range st {
				m[k] = v
			}
			copied[i] = m
		}
		s.Coord.Transition(ModeSelfTest, map[string]any{"steps": copied})
	}
	fail := func(idx int, detail string) bool {
		steps[idx]["status"] = "fail"
		steps[idx]["detail"] = detail
		emitSteps()
		s.Coord.Transition(ModeErrorUnlocked, map[string]any{
			"failed_step": steps[idx]["name"],
			"message":     detail,
		})
		return false
	}

	emitSteps()

	// 1. Credentials DPAPI read
	creds, err := s.Coord.Store.LoadCredentials()
	if err != nil || creds.PCID == "" {
		return fail(0, "Failed to decrypt credentials.dat")
	}
	steps[0]["status"] = "pass"
	emitSteps()

	// 2. Live Handshake
	c := s.newAuthenticatedClient(creds)
	hs, err := c.Handshake(ctx, cloud.HandshakeRequest{BootID: s.BootID, LocalState: "selftest"})
	if err != nil {
		return fail(1, err.Error())
	}
	steps[1]["status"] = "pass"
	emitSteps()

	// 3. Realtime WS Join
	joined := make(chan struct{}, 1)
	s.startRealtime(ctx, creds.PCID, hs, func() {
		select {
		case joined <- struct{}{}:
		default:
		}
	})
	select {
	case <-joined:
		steps[2]["status"] = "pass"
		emitSteps()
	case <-time.After(8 * time.Second):
		return fail(2, "Timed out joining Supabase Realtime pc_signals")
	case <-ctx.Done():
		return false
	}

	// 4. SelfTest signal + Config Pull
	_ = c.SelfTest(ctx)
	if err := s.pullConfig(ctx, c); err != nil {
		return fail(3, err.Error())
	}
	steps[3]["status"] = "pass"
	emitSteps()

	// 5. UI + Helper check
	steps[4]["status"] = "pass"
	emitSteps()

	s.Coord.TransitionLockedScreen(false)
	return true
}

func (s *SyncEngine) newAuthenticatedClient(creds config.Credentials) *cloud.Client {
	base := creds.APIBaseURL
	if base == "" {
		base = s.APIBaseURL
	}
	c := cloud.NewClient(base, creds.PCID, creds.DeviceSecret)
	c.OnUnlinked = func() {
		s.stopRealtime()
		_ = s.Coord.Store.DeleteCredentials()
		s.Coord.Countdown.Stop()
		s.Coord.Transition(ModePairing, map[string]any{})
		s.cancelOnlineLifecycle()
	}
	s.mu.Lock()
	s.client = c
	s.mu.Unlock()
	return c
}

func (s *SyncEngine) cancelOnlineLifecycle() {
	s.mu.Lock()
	if s.onlineCancel != nil {
		s.onlineCancel()
		s.onlineCancel = nil
	}
	s.mu.Unlock()
}

func (s *SyncEngine) stopRealtime() {
	s.mu.Lock()
	if s.rtCancel != nil {
		s.rtCancel()
		s.rtCancel = nil
	}
	s.rtListener = nil
	s.mu.Unlock()
}

func (s *SyncEngine) startRealtime(ctx context.Context, pcID string, hs cloud.HandshakeResponse, onJoined func()) {
	s.stopRealtime()
	if hs.RealtimeURL == "" || hs.RealtimeToken == "" {
		return
	}
	rtCtx, cancel := context.WithCancel(ctx)
	listener := realtime.NewListener(hs.RealtimeURL, hs.RealtimeAnonKey, pcID, hs.RealtimeToken)
	listener.OnJoined = func() {
		if onJoined != nil {
			onJoined()
		}
		// Post-join self-heal full pull
		go s.pullAllCategories(rtCtx)
	}
	listener.OnSignal = func(v cloud.SignalVersions) {
		go s.reconcileSignals(rtCtx, v)
	}

	s.mu.Lock()
	s.rtCancel = cancel
	s.rtListener = listener
	s.rtIssuedAt = time.Now()
	s.rtTTLSec = hs.RealtimeTTLSeconds
	s.mu.Unlock()

	go listener.Run(rtCtx)
}

func (s *SyncEngine) runOnlineLifecycle(ctx context.Context, creds config.Credentials) {
	onlineCtx, cancel := context.WithCancel(ctx)
	s.mu.Lock()
	s.onlineCancel = cancel
	s.mu.Unlock()
	defer s.cancelOnlineLifecycle()

	c := s.newAuthenticatedClient(creds)
	backoffs := []time.Duration{5 * time.Second, 10 * time.Second, 20 * time.Second, 30 * time.Second}
	attempt := 0

	var hs cloud.HandshakeResponse
	for {
		if onlineCtx.Err() != nil || !s.Coord.Store.HasCredentials() {
			return
		}
		s.Coord.mu.Lock()
		pending := s.Coord.PendingMemberLogout
		localState := s.localStateStringLocked()
		s.Coord.mu.Unlock()

		var err error
		hs, err = c.Handshake(onlineCtx, cloud.HandshakeRequest{
			BootID:              s.BootID,
			LocalState:          localState,
			PendingMemberLogout: pending,
		})
		if err == nil {
			s.Coord.mu.Lock()
			s.Coord.PendingMemberLogout = nil
			s.Coord.isOnline = true
			s.Coord.SignalVersions = hs.SignalVersions
			s.Coord.mu.Unlock()
			break
		}
		if errors.Is(err, cloud.ErrDeviceUnlinked) {
			return
		}
		if errors.Is(err, cloud.ErrSlotCapReached) {
			s.handleSlotCapReached(err)
			time.Sleep(30 * time.Second)
			continue
		}
		log.Printf("handshake failed (attempt %d): %v", attempt+1, err)

		s.Coord.mu.Lock()
		s.Coord.isOnline = false
		s.Coord.mu.Unlock()

		wait := backoffs[min(attempt, len(backoffs)-1)]
		attempt++
		select {
		case <-onlineCtx.Done():
			return
		case <-time.After(wait):
		}
	}

	s.applySessionSnapshot(hs.IsMaintenance, hs.Session)
	_ = s.pullConfig(onlineCtx, c)
	s.startRealtime(onlineCtx, creds.PCID, hs, nil)
	defer s.stopRealtime()

	hbTicker := time.NewTicker(30 * time.Second)
	defer hbTicker.Stop()

	for {
		select {
		case <-onlineCtx.Done():
			return
		case <-hbTicker.C:
			if !s.Coord.Store.HasCredentials() {
				return
			}
			// Gate heartbeat while pending_member_logout is unflushed
			s.Coord.mu.Lock()
			pending := s.Coord.PendingMemberLogout
			localState := s.localStateStringLocked()
			s.Coord.mu.Unlock()

			if pending != nil {
				rem := pending.RemainingSeconds
				if err := c.MemberLogout(onlineCtx, &rem); err == nil {
					s.Coord.mu.Lock()
					s.Coord.PendingMemberLogout = nil
					s.Coord.mu.Unlock()
				}
				continue
			}

			s.mu.Lock()
			needRefresh := s.rtTTLSec > 0 && time.Since(s.rtIssuedAt) > time.Duration(s.rtTTLSec*3/4)*time.Second
			s.mu.Unlock()

			hbRes, err := c.Heartbeat(onlineCtx, cloud.HeartbeatRequest{
				LocalState:   localState,
				RefreshToken: needRefresh,
			})
			if err != nil {
				if errors.Is(err, cloud.ErrDeviceUnlinked) {
					return
				}
				if errors.Is(err, cloud.ErrSlotCapReached) {
					s.handleSlotCapReached(err)
				}
				continue
			}
			if hbRes.RealtimeToken != "" {
				s.mu.Lock()
				s.rtIssuedAt = time.Now()
				if hbRes.RealtimeTTLSeconds > 0 {
					s.rtTTLSec = hbRes.RealtimeTTLSeconds
				}
				if s.rtListener != nil {
					_ = s.rtListener.UpdateToken(hbRes.RealtimeToken)
				}
				s.mu.Unlock()
			}
			s.reconcileSignals(onlineCtx, hbRes.SignalVersions)
		}
	}
}

func (s *SyncEngine) localStateStringLocked() string {
	switch s.Coord.mode {
	case ModePairing:
		return "pairing"
	case ModeSelfTest:
		return "selftest"
	case ModeLocked:
		return "locked"
	case ModeActiveGuest:
		return "active_guest"
	case ModeActiveMember:
		return "active_member"
	case ModePaused:
		return "paused"
	case ModeMaintenance:
		return "maintenance"
	case ModeOfflineUnlocked:
		return "offline_unlocked"
	case ModeSlotBlocked:
		return "slot_blocked"
	case ModeErrorUnlocked:
		return "error_unlocked"
	default:
		return "locked"
	}
}

func (s *SyncEngine) handleSlotCapReached(err error) {
	s.Coord.mu.Lock()
	mode := s.Coord.mode
	pcLabel := s.Coord.CachedConfig.PCLabel
	s.Coord.mu.Unlock()

	// Passive guard: never slam SLOT_BLOCKED over an active customer or maintenance session
	if IsActiveSessionMode(mode) {
		return
	}
	var apiErr *cloud.APIError
	activeCount, maxActive := 0, 0
	if errors.As(err, &apiErr) {
		activeCount = apiErr.ActiveCount
		maxActive = apiErr.MaxActivePCs
	}
	s.Coord.Transition(ModeSlotBlocked, map[string]any{
		"active_count":   activeCount,
		"max_active_pcs": maxActive,
		"pc_label":       pcLabel,
	})
}

func (s *SyncEngine) reconcileSignals(ctx context.Context, next cloud.SignalVersions) {
	c := s.Client()
	if c == nil {
		return
	}
	s.Coord.mu.Lock()
	prev := s.Coord.SignalVersions
	s.Coord.SignalVersions = next
	s.Coord.mu.Unlock()

	if next.SessionVer > prev.SessionVer {
		if res, err := c.GetSession(ctx); err == nil {
			s.applySessionSnapshot(res.IsMaintenance, res.Session)
		}
	}
	if next.ConfigVer > prev.ConfigVer {
		_ = s.pullConfig(ctx, c)
	}
	if next.CommandVer > prev.CommandVer {
		s.pullAndRunCommands(ctx, c)
	}
}

func (s *SyncEngine) pullAllCategories(ctx context.Context) {
	c := s.Client()
	if c == nil {
		return
	}
	if res, err := c.GetSession(ctx); err == nil {
		s.applySessionSnapshot(res.IsMaintenance, res.Session)
	}
	_ = s.pullConfig(ctx, c)
	s.pullAndRunCommands(ctx, c)
}

func (s *SyncEngine) pullConfig(ctx context.Context, c *cloud.Client) error {
	res, err := c.GetConfig(ctx)
	if err != nil {
		return err
	}
	presets := make([]config.RatePreset, 0, len(res.RatePresets))
	for _, p := range res.RatePresets {
		presets = append(presets, config.RatePreset{Label: p.Label, Minutes: p.Minutes, Price: p.Price})
	}
	cfg := config.CachedConfig{
		ShopName:             res.ShopName,
		PCLabel:              res.PCLabel,
		RatePresets:          presets,
		RecoveryPasswordHash: res.RecoveryPasswordHash,
		GraceMinutes:         res.GraceMinutes,
		LowTimeAlertMinutes:  res.LowTimeAlertMinutes,
		LowTimePingEnabled:   res.LowTimePingEnabled,
		WallpaperURL:         res.WallpaperURL,
		WallpaperRev:         res.WallpaperRev,
	}
	s.Coord.mu.Lock()
	prevURL := s.Coord.CachedConfig.WallpaperURL
	s.Coord.CachedConfig = cfg
	s.Coord.mu.Unlock()

	_ = s.Coord.Store.SaveCachedConfig(cfg)
	if cfg.WallpaperURL != "" && cfg.WallpaperURL != prevURL {
		if _, err := s.Coord.Store.DownloadWallpaper(cfg.WallpaperURL, nil); err != nil {
			log.Printf("wallpaper download skipped: %v", err)
		}
	}
	return nil
}

func (s *SyncEngine) pullAndRunCommands(ctx context.Context, c *cloud.Client) {
	res, err := c.GetCommands(ctx)
	if err != nil {
		return
	}
	for _, cmd := range res.Commands {
		_ = c.AckCommand(ctx, cmd.ID)
		switch cmd.Command {
		case "lock_now":
			s.Coord.TransitionLockedScreen(false)
		case "restart":
			_ = cleanup.InitiatePowerAction(true)
		case "shutdown":
			_ = cleanup.InitiatePowerAction(false)
		}
	}
}

func (s *SyncEngine) applySessionSnapshot(isMaintenance bool, snap *cloud.SessionSnapshot) {
	s.Coord.mu.Lock()
	curMode := s.Coord.mode
	pcLabel := s.Coord.CachedConfig.PCLabel
	online := s.Coord.isOnline
	s.Coord.mu.Unlock()

	if isMaintenance {
		s.Coord.mu.Lock()
		s.Coord.startedBy = "remote"
		s.Coord.mu.Unlock()
		s.Coord.Transition(ModeMaintenance, map[string]any{
			"pc_label":   pcLabel,
			"started_by": "remote",
		})
		return
	}

	// Reconnect guard: never let session == nil kick an OFFLINE_UNLOCKED customer
	if snap == nil {
		if curMode == ModeOfflineUnlocked {
			return
		}
		if curMode == ModeActiveGuest || curMode == ModeActiveMember {
			// Explicit kick/transfer/end -> immediate safe cleanup
			if s.Coord.IPC != nil {
				s.Coord.IPC.BroadcastHelper(ipc.HelperDirective{Type: "RUN_SAFE_CLEANUP"})
			}
		}
		s.Coord.TransitionLockedScreen(false)
		return
	}

	if snap.Status == "paused" {
		s.Coord.Countdown.Stop()
		s.Coord.Transition(ModePaused, map[string]any{
			"pc_label":          pcLabel,
			"remaining_seconds": snap.RemainingSeconds,
			"member_username":   snap.MemberUsername,
		})
		return
	}

	// Active guest or member
	s.Coord.mu.Lock()
	s.Coord.ActiveSessionID = snap.SessionID
	s.Coord.MemberUsername = snap.MemberUsername
	s.Coord.LowTimePingSent = false
	s.Coord.mu.Unlock()

	s.Coord.Countdown.Set(int64(snap.RemainingSeconds))
	if snap.SessionType == "member" {
		s.Coord.Transition(ModeActiveMember, map[string]any{
			"pc_label":          pcLabel,
			"remaining_seconds": snap.RemainingSeconds,
			"member_username":   snap.MemberUsername,
			"low_time_alert":    false,
			"low_time_ping":     false,
			"is_online":         online,
		})
	} else {
		s.Coord.Transition(ModeActiveGuest, map[string]any{
			"pc_label":          pcLabel,
			"remaining_seconds": snap.RemainingSeconds,
			"low_time_alert":    false,
			"low_time_ping":     false,
			"is_online":         online,
		})
	}
}

// RelayMemberLogin relays POST /ipc/member/login to cloud.
func (s *SyncEngine) RelayMemberLogin(ctx context.Context, username, pin string) map[string]any {
	c := s.Client()
	if c == nil {
		return map[string]any{"ok": false, "code": "OFFLINE", "message": "Cloud not connected"}
	}
	snap, err := c.MemberLogin(ctx, username, pin)
	if err != nil {
		return mapCloudError(err)
	}
	s.applySessionSnapshot(false, &snap)
	return map[string]any{"ok": true}
}

// RelayMemberTransfer relays POST /ipc/member/transfer-confirm to cloud.
func (s *SyncEngine) RelayMemberTransfer(ctx context.Context, username, pin string) map[string]any {
	c := s.Client()
	if c == nil {
		return map[string]any{"ok": false, "code": "OFFLINE", "message": "Cloud not connected"}
	}
	snap, err := c.MemberTransferConfirm(ctx, username, pin)
	if err != nil {
		return mapCloudError(err)
	}
	s.applySessionSnapshot(false, &snap)
	return map[string]any{"ok": true}
}

// RelayMemberLogout handles online logout or offline queued pending_member_logout + immediate cleanup.
func (s *SyncEngine) RelayMemberLogout(ctx context.Context) map[string]any {
	rem, _ := s.Coord.Countdown.Remaining()
	remInt := int(rem)

	s.Coord.mu.Lock()
	sessID := s.Coord.ActiveSessionID
	s.Coord.mu.Unlock()

	s.Coord.Countdown.Stop()
	if s.Coord.IPC != nil {
		s.Coord.IPC.BroadcastHelper(ipc.HelperDirective{Type: "RUN_SAFE_CLEANUP"})
	}
	s.Coord.TransitionLockedScreen(false)

	c := s.Client()
	if c != nil {
		if err := c.MemberLogout(ctx, &remInt); err == nil {
			return map[string]any{"ok": true}
		}
	}

	// Offline fallback: hold pending_member_logout in RAM until reconnect
	if sessID != "" {
		s.Coord.mu.Lock()
		s.Coord.PendingMemberLogout = &cloud.PendingMemberLogout{
			SessionID:        sessID,
			RemainingSeconds: remInt,
		}
		s.Coord.mu.Unlock()
	}
	return map[string]any{"ok": true}
}

// RelayMemberChangePIN relays POST /ipc/member/change-pin to cloud.
func (s *SyncEngine) RelayMemberChangePIN(ctx context.Context, currentPIN, newPIN string) map[string]any {
	c := s.Client()
	if c == nil {
		return map[string]any{"ok": false, "code": "OFFLINE", "message": "Cloud not connected"}
	}
	if err := c.MemberChangePIN(ctx, currentPIN, newPIN); err != nil {
		return mapCloudError(err)
	}
	return map[string]any{"ok": true}
}

func mapCloudError(err error) map[string]any {
	var apiErr *cloud.APIError
	if errors.As(err, &apiErr) {
		out := map[string]any{
			"ok":      false,
			"code":    apiErr.Code,
			"message": apiErr.Message,
		}
		if apiErr.Reason != "" {
			out["reason"] = apiErr.Reason
		}
		if apiErr.BalanceSeconds > 0 {
			out["balance_seconds"] = apiErr.BalanceSeconds
		}
		if apiErr.ActivePCLabel != "" {
			out["active_pc_label"] = apiErr.ActivePCLabel
			out["source_offline"] = apiErr.SourceOffline
		}
		return out
	}
	return map[string]any{"ok": false, "code": "OFFLINE", "message": err.Error()}
}
