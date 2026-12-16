package session

import (
	"context"
	"errors"

	"github.com/pisolite/agent/internal/cloud"
	"github.com/pisolite/agent/internal/ipc"
)

func offlineError() map[string]any {
	return map[string]any{"ok": false, "code": "OFFLINE", "message": "Cloud not connected"}
}

// RelayMemberLogin relays POST /ipc/member/login to cloud.
func (s *SyncEngine) RelayMemberLogin(ctx context.Context, username, pin string) map[string]any {
	c := s.Client()
	if c == nil {
		return offlineError()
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
		return offlineError()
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
		return offlineError()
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
