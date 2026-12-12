package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/gorilla/websocket"
	"github.com/pisolite/agent/internal/cleanup"
	"github.com/pisolite/agent/internal/config"
	"github.com/pisolite/agent/internal/ipc"
	"github.com/pisolite/agent/internal/lockdown"
	"github.com/pisolite/agent/internal/session"
)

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

func runService() {
	store := config.NewStore(config.DefaultDataDir)
	coord := session.NewCoordinator(store)

	uiToken := session.RandomHex(32)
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
			return coord.HandleLocalLockNow(context.Background(), nil)
		},
		SelfTestRetry: func() map[string]any {
			return map[string]any{"ok": false, "code": "INVALID_STATE", "message": "Not in ERROR_UNLOCKED"}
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
			return map[string]any{"ok": false, "code": "OFFLINE", "message": "Cloud not connected"}
		},
		MemberTransfer: func(username, pin string) map[string]any {
			return map[string]any{"ok": false, "code": "OFFLINE", "message": "Cloud not connected"}
		},
		MemberLogout: func() map[string]any {
			return map[string]any{"ok": false, "code": "INVALID_STATE", "message": "No active member session"}
		},
		MemberChangePIN: func(currentPIN, newPIN string) map[string]any {
			return map[string]any{"ok": false, "code": "OFFLINE", "message": "Cloud not connected"}
		},
	})
	coord.IPC = ipcSrv

	port, err := ipcSrv.Start()
	if err != nil {
		log.Fatalf("IPC server start failed: %v", err)
	}
	log.Printf("PisoLite Agent Service listening on 127.0.0.1:%d", port)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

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
				blocker.Engage()
			case "LOCK_RELEASE":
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
	log.Printf("PisoLite Uninstall triggered (cli=%v). Connect to Admin Named Pipe to verify owner credentials.", cliMode)
}
