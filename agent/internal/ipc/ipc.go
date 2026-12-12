package ipc

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gorilla/websocket"
)

// Envelope is the standard Go -> Tauri WebSocket frame.
type Envelope struct {
	Type string `json:"type"`
	Seq  int64  `json:"seq"`
	Mode string `json:"mode,omitempty"`
	Data any    `json:"data,omitempty"`
}

// HelperDirective is sent from Go Service to Go --helper over /ipc/helper/ws.
type HelperDirective struct {
	Type  string `json:"type"` // LOCK_ENGAGE | LOCK_RELEASE | RUN_SAFE_CLEANUP
	UIPID int    `json:"ui_pid,omitempty"`
}

// StateSnapshot is returned by GET /ipc/state.
type StateSnapshot struct {
	Mode string `json:"mode"`
	Seq  int64  `json:"seq"`
	Data any    `json:"data"`
}

// ActionHandlers connects the loopback IPC server to the Coordinator.
type ActionHandlers struct {
	GetState          func() StateSnapshot
	GetWallpaper      func() ([]byte, string, error)
	MemberLogin       func(username, pin string) map[string]any
	MemberTransfer    func(username, pin string) map[string]any
	MemberLogout      func() map[string]any
	MemberChangePIN   func(currentPIN, newPIN string) map[string]any
	OfflineChallenge  func() map[string]any
	OfflineUnlock     func(method, code, challengeCode string) map[string]any
	LocalLockNow      func() map[string]any
	SelfTestRetry     func() map[string]any
	UninstallPreflight func() map[string]any
	UninstallExecute  func(method, code, challengeCode string, confirmThawed bool) map[string]any
	UninstallFinish   func() map[string]any
	OnHelperConnect   func() HelperDirective
}

// Server serves loopback HTTP + WebSocket on 127.0.0.1:0.
type Server struct {
	uiToken     string
	helperToken string
	handlers    ActionHandlers

	ln     net.Listener
	httpSv *http.Server
	seq    atomic.Int64

	mu          sync.Mutex
	uiConns     map[*websocket.Conn]struct{}
	helperConns map[*websocket.Conn]struct{}
	upgrader    websocket.Upgrader
}

func NewServer(uiToken, helperToken string, handlers ActionHandlers) *Server {
	return &Server{
		uiToken:     uiToken,
		helperToken: helperToken,
		handlers:    handlers,
		uiConns:     make(map[*websocket.Conn]struct{}),
		helperConns: make(map[*websocket.Conn]struct{}),
		upgrader: websocket.Upgrader{
			CheckOrigin: func(r *http.Request) bool { return true },
		},
	}
}

func (s *Server) Start() (int, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	s.ln = ln

	mux := http.NewServeMux()
	mux.HandleFunc("/ipc/ws", s.handleUIWS)
	mux.HandleFunc("/ipc/helper/ws", s.handleHelperWS)
	mux.HandleFunc("/ipc/state", s.requireUIAuth(s.handleGetState))
	mux.HandleFunc("/ipc/assets/wallpaper", s.requireUIAuth(s.handleWallpaper))
	mux.HandleFunc("/ipc/member/login", s.requireUIAuth(s.handleMemberLogin))
	mux.HandleFunc("/ipc/member/transfer-confirm", s.requireUIAuth(s.handleMemberTransfer))
	mux.HandleFunc("/ipc/member/logout", s.requireUIAuth(s.handleMemberLogout))
	mux.HandleFunc("/ipc/member/change-pin", s.requireUIAuth(s.handleMemberChangePIN))
	mux.HandleFunc("/ipc/offline/challenge", s.requireUIAuth(s.handleOfflineChallenge))
	mux.HandleFunc("/ipc/offline/unlock", s.requireUIAuth(s.handleOfflineUnlock))
	mux.HandleFunc("/ipc/local/lock-now", s.requireUIAuth(s.handleLocalLockNow))
	mux.HandleFunc("/ipc/selftest/retry", s.requireUIAuth(s.handleSelfTestRetry))
	mux.HandleFunc("/ipc/uninstall/preflight", s.requireUIAuth(s.handleUninstallPreflight))
	mux.HandleFunc("/ipc/uninstall/execute", s.requireUIAuth(s.handleUninstallExecute))
	mux.HandleFunc("/ipc/uninstall/finish", s.requireUIAuth(s.handleUninstallFinish))

	s.httpSv = &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
	}
	go func() { _ = s.httpSv.Serve(ln) }()

	return ln.Addr().(*net.TCPAddr).Port, nil
}

func (s *Server) Shutdown(ctx context.Context) error {
	if s.httpSv != nil {
		return s.httpSv.Shutdown(ctx)
	}
	return nil
}

func (s *Server) HasConnectedUI() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.uiConns) > 0
}

func (s *Server) HasConnectedHelper() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.helperConns) > 0
}

func tokenMatch(expected, actual string) bool {
	if expected == "" || len(expected) != len(actual) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(expected), []byte(actual)) == 1
}

func (s *Server) extractUIToken(r *http.Request) string {
	auth := r.Header.Get("Authorization")
	if strings.HasPrefix(auth, "Bearer ") {
		return strings.TrimPrefix(auth, "Bearer ")
	}
	return r.URL.Query().Get("token")
}

func (s *Server) requireUIAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if !tokenMatch(s.uiToken, s.extractUIToken(r)) {
			writeJSON(w, http.StatusUnauthorized, map[string]any{
				"ok":      false,
				"code":    "UNAUTHORIZED",
				"message": "Invalid IPC token",
			})
			return
		}
		next(w, r)
	}
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func (s *Server) BroadcastUI(env Envelope) {
	if env.Seq == 0 {
		env.Seq = s.seq.Add(1)
	}
	s.mu.Lock()
	conns := make([]*websocket.Conn, 0, len(s.uiConns))
	for c := range s.uiConns {
		conns = append(conns, c)
	}
	s.mu.Unlock()

	for _, c := range conns {
		_ = c.SetWriteDeadline(time.Now().Add(3 * time.Second))
		if err := c.WriteJSON(env); err != nil {
			_ = c.Close()
		}
	}
}

func (s *Server) BroadcastHelper(dir HelperDirective) {
	s.mu.Lock()
	conns := make([]*websocket.Conn, 0, len(s.helperConns))
	for c := range s.helperConns {
		conns = append(conns, c)
	}
	s.mu.Unlock()

	for _, c := range conns {
		_ = c.SetWriteDeadline(time.Now().Add(3 * time.Second))
		if err := c.WriteJSON(dir); err != nil {
			_ = c.Close()
		}
	}
}

func (s *Server) handleUIWS(w http.ResponseWriter, r *http.Request) {
	if !tokenMatch(s.uiToken, r.URL.Query().Get("token")) {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	conn, err := s.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	s.mu.Lock()
	s.uiConns[conn] = struct{}{}
	s.mu.Unlock()

	if s.handlers.GetState != nil {
		snap := s.handlers.GetState()
		_ = conn.WriteJSON(Envelope{
			Type: "STATE_UPDATE",
			Seq:  snap.Seq,
			Mode: snap.Mode,
			Data: snap.Data,
		})
	}

	defer func() {
		s.mu.Lock()
		delete(s.uiConns, conn)
		s.mu.Unlock()
		_ = conn.Close()
	}()

	for {
		if _, _, err := conn.ReadMessage(); err != nil {
			return
		}
	}
}

func (s *Server) handleHelperWS(w http.ResponseWriter, r *http.Request) {
	if !tokenMatch(s.helperToken, r.URL.Query().Get("token")) {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	conn, err := s.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	s.mu.Lock()
	s.helperConns[conn] = struct{}{}
	s.mu.Unlock()

	// Immediately emit current mode's directive on every helper connect/reconnect
	if s.handlers.OnHelperConnect != nil {
		_ = conn.WriteJSON(s.handlers.OnHelperConnect())
	}

	defer func() {
		s.mu.Lock()
		delete(s.helperConns, conn)
		s.mu.Unlock()
		_ = conn.Close()
	}()

	for {
		if _, _, err := conn.ReadMessage(); err != nil {
			return
		}
	}
}

func (s *Server) handleGetState(w http.ResponseWriter, r *http.Request) {
	if s.handlers.GetState == nil {
		writeJSON(w, http.StatusOK, StateSnapshot{Mode: "LOCKED"})
		return
	}
	writeJSON(w, http.StatusOK, s.handlers.GetState())
}

func (s *Server) handleWallpaper(w http.ResponseWriter, r *http.Request) {
	if s.handlers.GetWallpaper == nil {
		http.NotFound(w, r)
		return
	}
	data, ct, err := s.handlers.GetWallpaper()
	if err != nil || len(data) == 0 {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write(data)
}

func (s *Server) handleMemberLogin(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Username string `json:"username"`
		PIN      string `json:"pin"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "code": "INVALID_BODY", "message": "Invalid JSON"})
		return
	}
	writeJSON(w, http.StatusOK, s.handlers.MemberLogin(body.Username, body.PIN))
}

func (s *Server) handleMemberTransfer(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Username string `json:"username"`
		PIN      string `json:"pin"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "code": "INVALID_BODY", "message": "Invalid JSON"})
		return
	}
	writeJSON(w, http.StatusOK, s.handlers.MemberTransfer(body.Username, body.PIN))
}

func (s *Server) handleMemberLogout(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.handlers.MemberLogout())
}

func (s *Server) handleMemberChangePIN(w http.ResponseWriter, r *http.Request) {
	var body struct {
		CurrentPIN string `json:"current_pin"`
		NewPIN     string `json:"new_pin"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "code": "INVALID_BODY", "message": "Invalid JSON"})
		return
	}
	writeJSON(w, http.StatusOK, s.handlers.MemberChangePIN(body.CurrentPIN, body.NewPIN))
}

func (s *Server) handleOfflineChallenge(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.handlers.OfflineChallenge())
}

func (s *Server) handleOfflineUnlock(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Method        string `json:"method"`
		Code          string `json:"code"`
		ChallengeCode string `json:"challenge_code"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "code": "INVALID_BODY", "message": "Invalid JSON"})
		return
	}
	writeJSON(w, http.StatusOK, s.handlers.OfflineUnlock(body.Method, body.Code, body.ChallengeCode))
}

func (s *Server) handleLocalLockNow(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.handlers.LocalLockNow())
}

func (s *Server) handleSelfTestRetry(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.handlers.SelfTestRetry())
}

func (s *Server) handleUninstallPreflight(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.handlers.UninstallPreflight())
}

func (s *Server) handleUninstallExecute(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Method        string `json:"method"`
		Code          string `json:"code"`
		ChallengeCode string `json:"challenge_code"`
		ConfirmThawed bool   `json:"confirm_thawed"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "code": "INVALID_BODY", "message": "Invalid JSON"})
		return
	}
	writeJSON(w, http.StatusOK, s.handlers.UninstallExecute(body.Method, body.Code, body.ChallengeCode, body.ConfirmThawed))
}

func (s *Server) handleUninstallFinish(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.handlers.UninstallFinish())
}

func (s *Server) Addr() string {
	if s.ln == nil {
		return ""
	}
	return fmt.Sprintf("http://%s", s.ln.Addr().String())
}
