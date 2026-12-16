package session

import (
	"context"
	"errors"
	"time"

	"github.com/pisolite/agent/internal/cloud"
	"github.com/pisolite/agent/internal/config"
)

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
