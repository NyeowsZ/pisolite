package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"os"
	"os/signal"
	"path/filepath"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/gorilla/websocket"
	"github.com/pisolite/agent/internal/cleanup"
	"github.com/pisolite/agent/internal/config"
	"github.com/pisolite/agent/internal/installer"
	"github.com/pisolite/agent/internal/ipc"
	"github.com/pisolite/agent/internal/lockdown"
	"github.com/pisolite/agent/internal/session"
	"golang.org/x/sys/windows/svc"
)

var defaultAPIBaseURL = "http://localhost:3000"

func main() {
	helperMode := flag.Bool("helper", false, "Run in interactive Session 1 helper mode")
	uninstallMode := flag.Bool("uninstall", false, "Run owner-authenticated uninstaller")
	cliMode := flag.Bool("cli", false, "Force console CLI mode for uninstall")
	forceSafeMode := flag.Bool("force-safemode", false, "Emergency uninstall strictly in Windows Safe Mode")
	flag.Parse()

	switch {
	case *helperMode:
		runHelper()
	case *uninstallMode:
		runUninstall(*cliMode, *forceSafeMode)
	default:
		runService()
	}
}

type pisoliteWindowsService struct{}

func (m *pisoliteWindowsService) Execute(args []string, r <-chan svc.ChangeRequest, s chan<- svc.Status) (bool, uint32) {
	const accepts = svc.AcceptStop | svc.AcceptShutdown
	s <- svc.Status{State: svc.StartPending}

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		runAgentLoop(ctx)
	}()

	s <- svc.Status{State: svc.Running, Accepts: accepts}

	for {
		select {
		case c := <-r:
			switch c.Cmd {
			case svc.Interrogate:
				s <- c.CurrentStatus
			case svc.Stop, svc.Shutdown:
				s <- svc.Status{State: svc.StopPending}
				cancel()
				<-done
				return false, 0
			}
		case <-done:
			return false, 0
		}
	}
}

func runService() {
	if isSvc, err := svc.IsWindowsService(); err == nil && isSvc {
		if err := svc.Run("PisoLite", &pisoliteWindowsService{}); err != nil {
			log.Fatalf("Windows service failed: %v", err)
		}
		return
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	runAgentLoop(ctx)
}

func runAgentLoop(ctx context.Context) {
	dataDir := os.Getenv("PISOLITE_DATA_DIR")
	if dataDir == "" {
		dataDir = config.DefaultDataDir
	}
	apiBaseURL := os.Getenv("PISOLITE_API_BASE_URL")
	if apiBaseURL == "" {
		apiBaseURL = defaultAPIBaseURL
	}

	store := config.NewStore(dataDir)
	coord := session.NewCoordinator(store)
	syncEng := session.NewSyncEngine(coord, apiBaseURL)

	uiToken := os.Getenv("PISOLITE_IPC_TOKEN")
	if uiToken == "" {
		uiToken = session.RandomHex(32)
	}
	helperToken := session.RandomHex(32)

	ipcSrv := ipc.NewServer(uiToken, helperToken, ipc.ActionHandlers{
		GetState:        coord.Snapshot,
		GetWallpaper:    store.ReadWallpaper,
		OnHelperConnect: coord.CurrentHelperDirective,
		OfflineChallenge: func() map[string]any {
			code, ttl, err := coord.Verifier.IssueChallenge()
			if err != nil {
				return map[string]any{"ok": false, "code": "INTERNAL_ERROR", "message": err.Error()}
			}
			return map[string]any{"ok": true, "challenge_code": code, "expires_in_sec": ttl}
		},
		OfflineUnlock: coord.HandleOfflineUnlock,
		LocalLockNow: func() map[string]any {
			return coord.HandleLocalLockNow(ctx, syncEng.Client())
		},
		SelfTestRetry: func() map[string]any {
			if coord.Snapshot().Mode != session.ModeErrorUnlocked {
				return map[string]any{"ok": false, "code": "INVALID_STATE", "message": "Not in ERROR_UNLOCKED"}
			}
			go syncEng.RunSelfTest(ctx)
			return map[string]any{"ok": true}
		},
		UninstallPreflight: func() map[string]any {
			return map[string]any{
				"ok":                   true,
				"is_paired":            store.HasCredentials(),
				"deep_freeze_detected": false,
			}
		},
		UninstallExecute: func(method, code, challengeCode string, confirmThawed bool) map[string]any {
			return map[string]any{"ok": false, "code": "INVALID_CREDENTIALS", "message": "Owner auth required"}
		},
		UninstallFinish: func() map[string]any {
			return map[string]any{"ok": true}
		},
		MemberLogin: func(username, pin string) map[string]any {
			return syncEng.RelayMemberLogin(ctx, username, pin)
		},
		MemberTransfer: func(username, pin string) map[string]any {
			return syncEng.RelayMemberTransfer(ctx, username, pin)
		},
		MemberLogout: func() map[string]any {
			return syncEng.RelayMemberLogout(ctx)
		},
		MemberChangePIN: func(currentPIN, newPIN string) map[string]any {
			return syncEng.RelayMemberChangePIN(ctx, currentPIN, newPIN)
		},
	})
	coord.IPC = ipcSrv

	port, err := ipcSrv.Start()
	if err != nil {
		log.Fatalf("IPC server start failed: %v", err)
	}
	log.Printf("PisoLite Agent Service listening on 127.0.0.1:%d (API: %s)", port, apiBaseURL)

	go startUIWatchdog(ctx, port, uiToken, helperToken)
	syncEng.Start(ctx)

	ticker := time.NewTicker(1 * time.Second)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			_ = ipcSrv.Shutdown(context.Background())
			return
		case <-ticker.C:
			coord.Tick1s()
		}
	}
}

func runHelper() {
	port := os.Getenv("PISOLITE_IPC_PORT")
	token := os.Getenv("PISOLITE_HELPER_TOKEN")
	if port == "" || token == "" {
		log.Fatal("PISOLITE_IPC_PORT and PISOLITE_HELPER_TOKEN are required in --helper mode")
	}

	blocker := lockdown.NewKeyboardBlocker()
	defer blocker.Release()

	var locked atomic.Bool
	var uiPID atomic.Uint32

	// 500ms focus guard while locked
	go func() {
		ticker := time.NewTicker(500 * time.Millisecond)
		defer ticker.Stop()
		for range ticker.C {
			if locked.Load() {
				lockdown.AssertForegroundUI(uiPID.Load())
			}
		}
	}()

	wsURL := fmt.Sprintf("ws://127.0.0.1:%s/ipc/helper/ws?token=%s", port, token)
	selfPID := uint32(os.Getpid())

	for {
		conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
		if err != nil {
			time.Sleep(500 * time.Millisecond)
			continue
		}
		for {
			var dir ipc.HelperDirective
			if err := conn.ReadJSON(&dir); err != nil {
				_ = conn.Close()
				break
			}
			switch dir.Type {
			case "LOCK_ENGAGE":
				uiPID.Store(uint32(dir.UIPID))
				locked.Store(true)
				blocker.Engage()
				lockdown.AssertForegroundUI(uint32(dir.UIPID))
			case "LOCK_RELEASE":
				locked.Store(false)
				blocker.Release()
			case "RUN_SAFE_CLEANUP":
				go cleanup.RunSafeCleanup(selfPID, uint32(dir.UIPID))
			}
		}
	}
}

func runUninstall(cliMode, forceSafeMode bool) {
	_ = os.Chdir(os.TempDir())
	if forceSafeMode {
		log.Println("Safe Mode emergency uninstall requested (requires Windows Safe Mode).")
		_ = lockdown.RestoreAllUserPolicies()
		return
	}
	installDir := config.DefaultInstallDir
	if exePath, err := os.Executable(); err == nil {
		installDir = filepath.Dir(exePath)
	}
	dataDir := os.Getenv("PISOLITE_DATA_DIR")
	if dataDir == "" {
		dataDir = config.DefaultDataDir
	}
	store := config.NewStore(dataDir)
	isPaired := store.HasCredentials()
	var otpSecret, recoveryHash string
	if isPaired {
		if creds, err := store.LoadCredentials(); err == nil {
			otpSecret = creds.OfflineOTPSecret
		}
		if cfg, err := store.LoadCachedConfig(); err == nil {
			recoveryHash = cfg.RecoveryPasswordHash
		}
	}
	if err := installer.UninstallInteractive(installDir, isPaired, otpSecret, recoveryHash, lockdown.RestoreAllUserPolicies); err != nil {
		log.Fatalf("Uninstall failed: %v", err)
	}
}
