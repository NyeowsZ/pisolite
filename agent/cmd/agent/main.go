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
		if agentCfg, err := config.LoadAgentConfig(dataDir); err == nil && agentCfg.APIBaseURL != "" {
			apiBaseURL = agentCfg.APIBaseURL
		}
	}
	if apiBaseURL == "" {
		apiBaseURL = defaultAPIBaseURL
	}

	store := config.NewStore(dataDir)
	coord := session.NewCoordinator(store)
	syncEng := session.NewSyncEngine(coord, apiBaseURL)

	isSvc, _ := svc.IsWindowsService()
	if isSvc {
		coord.OnPolicyChange = func(locked bool) {
			if locked {
				if sid := activeConsoleUserSID(); sid != "" {
					if err := lockdown.SetCADPolicies(sid, true); err != nil {
						log.Printf("SetCADPolicies(locked=true) warning: %v", err)
					}
				}
			} else {
				_ = lockdown.RestoreAllUserPolicies()
			}
		}
	}

	uiToken := os.Getenv("PISOLITE_IPC_TOKEN")
	if uiToken == "" {
		uiToken = session.RandomHex(32)
	}
	helperToken := session.RandomHex(32)

	var uninstallVerified atomic.Bool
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
			procs, _ := installer.ListRunningProcesses()
			freezeDetected, freezeTool := installer.DetectFreezeToolFromList(procs)
			return map[string]any{
				"ok":                   true,
				"is_paired":            store.HasCredentials(),
				"deep_freeze_detected": freezeDetected,
				"freeze_tool_name":     freezeTool,
			}
		},
		UninstallExecute: func(method, code, challengeCode string, confirmThawed bool) map[string]any {
			procs, _ := installer.ListRunningProcesses()
			if freezeDetected, freezeTool := installer.DetectFreezeToolFromList(procs); freezeDetected && !confirmThawed {
				return map[string]any{
					"ok":      false,
					"code":    "DEEP_FREEZE_CONFIRM_REQUIRED",
					"message": fmt.Sprintf("%s detected. Confirm this PC is THAWED before uninstalling.", freezeTool),
				}
			}
			if store.HasCredentials() {
				creds, err := store.LoadCredentials()
				if err != nil {
					return map[string]any{"ok": false, "code": "INTERNAL_ERROR", "message": "Failed to load credentials"}
				}
				cfg, _ := store.LoadCachedConfig()
				var verifyErr error
				switch method {
				case "totp":
					verifyErr = coord.Verifier.VerifyTOTP(creds.OfflineOTPSecret, code)
				case "challenge":
					verifyErr = coord.Verifier.VerifyChallenge(creds.OfflineOTPSecret, challengeCode, code)
				case "recovery":
					verifyErr = coord.Verifier.VerifyRecoveryPassword(cfg.RecoveryPasswordHash, code)
				default:
					return map[string]any{"ok": false, "code": "INVALID_METHOD", "message": "Unsupported verification method"}
				}
				if verifyErr != nil {
					return map[string]any{"ok": false, "code": "INVALID_CREDENTIALS", "message": verifyErr.Error()}
				}
			}
			uninstallVerified.Store(true)
			return map[string]any{"ok": true}
		},
		UninstallFinish: func() map[string]any {
			if !uninstallVerified.Load() {
				return map[string]any{"ok": false, "code": "VERIFICATION_REQUIRED", "message": "Owner verification is required before finishing uninstall."}
			}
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

	go startUIWatchdog(ctx, port, uiToken, helperToken, coord.SetUIPID)
	syncEng.Start(ctx)

	ticker := time.NewTicker(1 * time.Second)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			if isSvc {
				_ = lockdown.RestoreAllUserPolicies()
			}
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
	installDir := config.DefaultInstallDir
	if exePath, err := os.Executable(); err == nil {
		installDir = filepath.Dir(exePath)
	}
	dataDir := os.Getenv("PISOLITE_DATA_DIR")
	if dataDir == "" {
		dataDir = config.DefaultDataDir
	}
	if forceSafeMode {
		if err := installer.UninstallSafeMode(installDir, dataDir, lockdown.RestoreAllUserPolicies); err != nil {
			log.Fatalf("Safe Mode emergency uninstall failed: %v", err)
		}
		log.Println("Safe Mode emergency uninstall complete.")
		return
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
	onPairedUninstall := func() {
		// Best-effort audit log; cloud admin-alert endpoint will be wired here once available.
		log.Printf("Paired PC uninstall authorized by owner (dataDir=%s).", dataDir)
	}
	if err := installer.UninstallInteractive(installDir, dataDir, isPaired, otpSecret, recoveryHash, lockdown.RestoreAllUserPolicies, onPairedUninstall); err != nil {
		log.Fatalf("Uninstall failed: %v", err)
	}
}
