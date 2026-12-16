package cloud

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

var (
	ErrDeviceUnlinked = errors.New("DEVICE_UNLINKED")
	ErrSlotCapReached = errors.New("SLOT_CAP_REACHED")
)

// APIError represents a structured backend error envelope.
type APIError struct {
	StatusCode     int
	Code           string `json:"code"`
	Message        string `json:"message"`
	Reason         string `json:"reason,omitempty"`
	BalanceSeconds int    `json:"balance_seconds,omitempty"`
	ActivePCLabel  string `json:"active_pc_label,omitempty"`
	SourceOffline  bool   `json:"source_offline,omitempty"`
	ActiveCount    int    `json:"active_count,omitempty"`
	MaxActivePCs   int    `json:"max_active_pcs,omitempty"`
}

func (e *APIError) Error() string {
	return fmt.Sprintf("api error %d (%s): %s", e.StatusCode, e.Code, e.Message)
}

func (e *APIError) Is(target error) bool {
	if target == ErrDeviceUnlinked {
		return e.StatusCode == http.StatusUnauthorized && e.Code == "DEVICE_UNLINKED"
	}
	if target == ErrSlotCapReached {
		return e.StatusCode == http.StatusForbidden && e.Code == "SLOT_CAP_REACHED"
	}
	return false
}

// Client talks to the PisoLite Next.js /api/pc/* endpoints.
type Client struct {
	BaseURL      string
	PCID         string
	DeviceSecret string
	HTTP         *http.Client
	OnUnlinked   func()
}

func NewClient(baseURL, pcID, deviceSecret string) *Client {
	return &Client{
		BaseURL:      strings.TrimRight(baseURL, "/"),
		PCID:         pcID,
		DeviceSecret: deviceSecret,
		HTTP:         &http.Client{Timeout: 15 * time.Second},
	}
}

func (c *Client) doJSON(ctx context.Context, method, path string, body any, extraHeaders map[string]string, authPC bool, out any) error {
	var bodyReader io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		bodyReader = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.BaseURL+path, bodyReader)
	if err != nil {
		return err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if authPC {
		req.Header.Set("X-PC-ID", c.PCID)
		req.Header.Set("X-Device-Secret", c.DeviceSecret)
	}
	for k, v := range extraHeaders {
		req.Header.Set(k, v)
	}

	resp, err := c.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 2*1024*1024))
	if err != nil {
		return err
	}

	if resp.StatusCode >= 400 {
		apiErr := &APIError{StatusCode: resp.StatusCode}
		_ = json.Unmarshal(raw, apiErr)
		if apiErr.Code == "" {
			var wrapped struct {
				Error *APIError `json:"error"`
			}
			if err := json.Unmarshal(raw, &wrapped); err == nil && wrapped.Error != nil {
				wrapped.Error.StatusCode = resp.StatusCode
				apiErr = wrapped.Error
			}
		}
		if apiErr.Code == "" {
			apiErr.Code = http.StatusText(resp.StatusCode)
		}
		if errors.Is(apiErr, ErrDeviceUnlinked) && c.OnUnlinked != nil {
			c.OnUnlinked()
		}
		return apiErr
	}

	if out != nil && len(raw) > 0 {
		if err := json.Unmarshal(raw, out); err != nil {
			return fmt.Errorf("decode %s: %w", path, err)
		}
	}
	return nil
}

// SignalVersions tracks monotonically increasing per-category signal counters.
type SignalVersions struct {
	SessionVer int64 `json:"session_ver"`
	ConfigVer  int64 `json:"config_ver"`
	CommandVer int64 `json:"command_ver"`
}

type PairInitResponse struct {
	PairCode    string `json:"pair_code"`
	ClaimSecret string `json:"claim_secret"`
	QRPayload   string `json:"qr_payload"`
	ExpiresAt   string `json:"expires_at"`
}

func (c *Client) PairInit(ctx context.Context) (PairInitResponse, error) {
	var out PairInitResponse
	err := c.doJSON(ctx, http.MethodPost, "/api/pc/pair/init", map[string]any{}, nil, false, &out)
	return out, err
}

type PairStatusResponse struct {
	Status           string `json:"status"`
	PCID             string `json:"pc_id,omitempty"`
	DeviceSecret     string `json:"device_secret,omitempty"`
	OfflineOTPSecret string `json:"offline_otp_secret,omitempty"`
}

func (c *Client) PairStatus(ctx context.Context, pairCode, claimSecret string) (PairStatusResponse, error) {
	var out PairStatusResponse
	err := c.doJSON(
		ctx,
		http.MethodGet,
		"/api/pc/pair/status?pair_code="+pairCode,
		nil,
		map[string]string{"X-Claim-Secret": claimSecret},
		false,
		&out,
	)
	return out, err
}

type PendingMemberLogout struct {
	SessionID        string `json:"session_id"`
	RemainingSeconds int    `json:"remaining_seconds"`
}

type HandshakeRequest struct {
	BootID              string               `json:"boot_id"`
	LocalState          string               `json:"local_state,omitempty"`
	PendingMemberLogout *PendingMemberLogout `json:"pending_member_logout,omitempty"`
}

type SessionSnapshot struct {
	SessionID        string `json:"session_id"`
	SessionType      string `json:"session_type"`
	Status           string `json:"status"`
	RemainingSeconds int    `json:"remaining_seconds"`
	MemberUsername   string `json:"member_username,omitempty"`
}

// UnmarshalJSON accepts both {id, type} (canonical API response) and {session_id, session_type}.
func (s *SessionSnapshot) UnmarshalJSON(data []byte) error {
	type rawSnapshot struct {
		ID               string `json:"id"`
		SessionID        string `json:"session_id"`
		Type             string `json:"type"`
		SessionType      string `json:"session_type"`
		Status           string `json:"status"`
		RemainingSeconds int    `json:"remaining_seconds"`
		MemberUsername   string `json:"member_username,omitempty"`
	}
	var raw rawSnapshot
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	s.SessionID = raw.SessionID
	if s.SessionID == "" {
		s.SessionID = raw.ID
	}
	s.SessionType = raw.SessionType
	if s.SessionType == "" {
		s.SessionType = raw.Type
	}
	s.Status = raw.Status
	s.RemainingSeconds = raw.RemainingSeconds
	s.MemberUsername = raw.MemberUsername
	return nil
}

type HandshakeResponse struct {
	PCID               string           `json:"pc_id"`
	PCLabel            string           `json:"pc_label"`
	IsMaintenance      bool             `json:"is_maintenance"`
	RealtimeURL        string           `json:"realtime_url"`
	RealtimeAnonKey    string           `json:"realtime_anon_key"`
	RealtimeToken      string           `json:"realtime_token"`
	RealtimeTTLSeconds int              `json:"realtime_ttl_seconds"`
	SignalVersions     SignalVersions   `json:"signal_versions"`
	Session            *SessionSnapshot `json:"session"`
}

func (c *Client) Handshake(ctx context.Context, req HandshakeRequest) (HandshakeResponse, error) {
	var out HandshakeResponse
	err := c.doJSON(ctx, http.MethodPost, "/api/pc/handshake", req, nil, true, &out)
	return out, err
}

func (c *Client) SelfTest(ctx context.Context) error {
	return c.doJSON(ctx, http.MethodPost, "/api/pc/selftest", map[string]any{}, nil, true, nil)
}

type HeartbeatRequest struct {
	LocalState   string `json:"local_state,omitempty"`
	RefreshToken bool   `json:"refresh_token,omitempty"`
}

type HeartbeatResponse struct {
	OK                 bool           `json:"ok"`
	SignalVersions     SignalVersions `json:"signal_versions"`
	RealtimeToken      string         `json:"realtime_token,omitempty"`
	RealtimeTTLSeconds int            `json:"realtime_ttl_seconds,omitempty"`
}

func (c *Client) Heartbeat(ctx context.Context, req HeartbeatRequest) (HeartbeatResponse, error) {
	var out HeartbeatResponse
	err := c.doJSON(ctx, http.MethodPost, "/api/pc/heartbeat", req, nil, true, &out)
	return out, err
}

func (c *Client) MaintenanceExit(ctx context.Context) error {
	return c.doJSON(ctx, http.MethodPost, "/api/pc/maintenance/exit", map[string]any{}, nil, true, nil)
}

type SessionPullResponse struct {
	IsMaintenance bool             `json:"is_maintenance"`
	Session       *SessionSnapshot `json:"session"`
}

func (c *Client) GetSession(ctx context.Context) (SessionPullResponse, error) {
	var out SessionPullResponse
	err := c.doJSON(ctx, http.MethodGet, "/api/pc/session", nil, nil, true, &out)
	return out, err
}

type ConfigPullResponse struct {
	ShopName             string `json:"shop_name"`
	PCLabel              string `json:"pc_label"`
	RecoveryPasswordHash string `json:"recovery_password_hash"`
	GraceMinutes         int    `json:"grace_minutes"`
	LowTimeAlertMinutes  int    `json:"low_time_alert_minutes"`
	LowTimePingEnabled   bool   `json:"low_time_ping_enabled"`
	WallpaperURL         string `json:"wallpaper_url"`
	WallpaperRev         int    `json:"wallpaper_rev"`
	RatePresets          []struct {
		Label   string `json:"label"`
		Minutes int    `json:"minutes"`
		Price   int    `json:"price"`
	} `json:"rate_presets"`
}

func (c *Client) GetConfig(ctx context.Context) (ConfigPullResponse, error) {
	var out ConfigPullResponse
	err := c.doJSON(ctx, http.MethodGet, "/api/pc/config", nil, nil, true, &out)
	return out, err
}

type PCCommand struct {
	ID      string `json:"id"`
	Command string `json:"command"`
}

type CommandsPullResponse struct {
	Commands []PCCommand `json:"commands"`
}

func (c *Client) GetCommands(ctx context.Context) (CommandsPullResponse, error) {
	var out CommandsPullResponse
	err := c.doJSON(ctx, http.MethodGet, "/api/pc/commands", nil, nil, true, &out)
	return out, err
}

func (c *Client) AckCommand(ctx context.Context, commandID string) error {
	return c.doJSON(ctx, http.MethodPost, "/api/pc/commands/"+commandID+"/ack", map[string]any{}, nil, true, nil)
}

func (c *Client) MemberLogin(ctx context.Context, username, pin string) (SessionSnapshot, error) {
	var out struct {
		Session SessionSnapshot `json:"session"`
	}
	err := c.doJSON(ctx, http.MethodPost, "/api/pc/member/login", map[string]string{
		"username": username,
		"pin":      pin,
	}, nil, true, &out)
	return out.Session, err
}

func (c *Client) MemberTransferConfirm(ctx context.Context, username, pin string) (SessionSnapshot, error) {
	var out struct {
		Session SessionSnapshot `json:"session"`
	}
	err := c.doJSON(ctx, http.MethodPost, "/api/pc/member/transfer-confirm", map[string]string{
		"username": username,
		"pin":      pin,
	}, nil, true, &out)
	return out.Session, err
}

func (c *Client) MemberLogout(ctx context.Context, remainingSeconds *int) error {
	body := map[string]any{}
	if remainingSeconds != nil {
		body["remaining_seconds"] = *remainingSeconds
	}
	return c.doJSON(ctx, http.MethodPost, "/api/pc/member/logout", body, nil, true, nil)
}

func (c *Client) MemberChangePIN(ctx context.Context, currentPIN, newPIN string) error {
	return c.doJSON(ctx, http.MethodPost, "/api/pc/member/change-pin", map[string]string{
		"current_pin": currentPIN,
		"new_pin":     newPIN,
	}, nil, true, nil)
}
