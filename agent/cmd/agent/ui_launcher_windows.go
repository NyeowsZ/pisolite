package main

import (
	"context"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unicode/utf16"
	"unsafe"

	"github.com/pisolite/agent/internal/installer"
	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"
)

var (
	wtsapi32 = windows.NewLazySystemDLL("wtsapi32.dll")
	userenv  = windows.NewLazySystemDLL("userenv.dll")
	kernel32 = windows.NewLazySystemDLL("kernel32.dll")
	advapi32 = windows.NewLazySystemDLL("advapi32.dll")

	procWTSGetActiveConsoleSessionId = kernel32.NewProc("WTSGetActiveConsoleSessionId")
	procWTSQueryUserToken            = wtsapi32.NewProc("WTSQueryUserToken")
	procCreateEnvironmentBlock       = userenv.NewProc("CreateEnvironmentBlock")
	procDestroyEnvironmentBlock      = userenv.NewProc("DestroyEnvironmentBlock")
	procCreateProcessAsUserW         = advapi32.NewProc("CreateProcessAsUserW")
)

// activeConsoleUserSID returns the Windows SID string of the currently logged-in
// interactive desktop user, or "" if no console user session is active.
func activeConsoleUserSID() string {
	sessID, _, _ := procWTSGetActiveConsoleSessionId.Call()
	if uint32(sessID) == 0xFFFFFFFF {
		return ""
	}
	var userToken windows.Token
	r1, _, _ := procWTSQueryUserToken.Call(sessID, uintptr(unsafe.Pointer(&userToken)))
	if r1 == 0 {
		return ""
	}
	defer userToken.Close()
	tu, err := userToken.GetTokenUser()
	if err != nil || tu == nil || tu.User.Sid == nil {
		return ""
	}
	return tu.User.Sid.String()
}

// startUIWatchdog ensures pisolite-ui.exe and pisolite-agent.exe --helper are running
// in the active user's desktop session whenever the agent runs as a Windows Service (Session 0).
func startUIWatchdog(ctx context.Context, port int, uiToken, helperToken string, onUILaunched func(pid int)) {
	isSvc, err := svc.IsWindowsService()
	if err != nil || !isSvc {
		return
	}

	exePath, err := os.Executable()
	if err != nil {
		return
	}
	installDir := filepath.Dir(exePath)
	uiExe := filepath.Join(installDir, "pisolite-ui.exe")

	var helperHandle windows.Handle
	isHelperAlive := func() bool {
		if helperHandle == 0 {
			return false
		}
		var code uint32
		if err := windows.GetExitCodeProcess(helperHandle, &code); err != nil {
			return false
		}
		const stillActive = 259
		if code == stillActive {
			return true
		}
		_ = windows.CloseHandle(helperHandle)
		helperHandle = 0
		return false
	}

	tryLaunch := func() {
		// 1. Ensure Session 1 lockdown/keyboard-blocker helper is running
		if !isHelperAlive() {
			h, _, err := launchInActiveSession(exePath, fmt.Sprintf(`"%s" --helper`, exePath), installDir, []string{
				fmt.Sprintf("PISOLITE_IPC_PORT=%d", port),
				fmt.Sprintf("PISOLITE_HELPER_TOKEN=%s", helperToken),
			}, true)
			if err != nil {
				log.Printf("Helper watchdog launch skipped/failed: %v", err)
			} else {
				helperHandle = h
				log.Printf("Helper watchdog launched %s --helper in active desktop session", exePath)
			}
		}

		// 2. Ensure pisolite-ui.exe is running
		if _, err := os.Stat(uiExe); err != nil {
			return
		}
		procs, err := installer.ListRunningProcesses()
		if err == nil {
			for _, p := range procs {
				if strings.EqualFold(p, "pisolite-ui.exe") {
					return
				}
			}
		}
		h, pid, err := launchInActiveSession(uiExe, fmt.Sprintf(`"%s"`, uiExe), installDir, []string{
			fmt.Sprintf("PISOLITE_IPC_PORT=%d", port),
			fmt.Sprintf("PISOLITE_IPC_TOKEN=%s", uiToken),
		}, false)
		if err != nil {
			log.Printf("UI watchdog launch skipped/failed: %v", err)
		} else {
			_ = windows.CloseHandle(h)
			if onUILaunched != nil && pid > 0 {
				onUILaunched(int(pid))
			}
			log.Printf("UI watchdog launched %s (PID %d) in active desktop session", uiExe, pid)
		}
	}

	// Launch immediately, then verify every 3 seconds
	tryLaunch()
	ticker := time.NewTicker(3 * time.Second)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			if helperHandle != 0 {
				_ = windows.TerminateProcess(helperHandle, 0)
				_ = windows.CloseHandle(helperHandle)
			}
			return
		case <-ticker.C:
			tryLaunch()
		}
	}
}

func launchInActiveSession(appPath, cmdLineStr, workDir string, extraEnv []string, noWindow bool) (windows.Handle, uint32, error) {
	sessID, _, _ := procWTSGetActiveConsoleSessionId.Call()
	if uint32(sessID) == 0xFFFFFFFF {
		return 0, 0, fmt.Errorf("no active console session")
	}

	var userToken windows.Token
	r1, _, err := procWTSQueryUserToken.Call(sessID, uintptr(unsafe.Pointer(&userToken)))
	if r1 == 0 {
		return 0, 0, fmt.Errorf("WTSQueryUserToken(session=%d): %w", sessID, err)
	}
	defer userToken.Close()

	var envBlock uintptr
	r1, _, err = procCreateEnvironmentBlock.Call(uintptr(unsafe.Pointer(&envBlock)), uintptr(userToken), 0)
	if r1 == 0 {
		return 0, 0, fmt.Errorf("CreateEnvironmentBlock: %w", err)
	}
	defer procDestroyEnvironmentBlock.Call(envBlock)

	envUTF16 := appendEnvVarsToBlock(envBlock, extraEnv)

	desktop, _ := syscall.UTF16PtrFromString(`winsta0\default`)
	appName, _ := syscall.UTF16PtrFromString(appPath)
	cmdLine, _ := syscall.UTF16PtrFromString(cmdLineStr)
	dirPtr, _ := syscall.UTF16PtrFromString(workDir)

	var si windows.StartupInfo
	si.Cb = uint32(unsafe.Sizeof(si))
	si.Desktop = desktop

	var pi windows.ProcessInformation
	const (
		createUnicodeEnvironment = 0x00000400
		createNoWindow           = 0x08000000
	)
	flags := uintptr(createUnicodeEnvironment)
	if noWindow {
		flags |= createNoWindow
	}

	r1, _, err = procCreateProcessAsUserW.Call(
		uintptr(userToken),
		uintptr(unsafe.Pointer(appName)),
		uintptr(unsafe.Pointer(cmdLine)),
		0,
		0,
		0,
		flags,
		uintptr(unsafe.Pointer(&envUTF16[0])),
		uintptr(unsafe.Pointer(dirPtr)),
		uintptr(unsafe.Pointer(&si)),
		uintptr(unsafe.Pointer(&pi)),
	)
	if r1 == 0 {
		return 0, 0, fmt.Errorf("CreateProcessAsUserW: %w", err)
	}
	_ = windows.CloseHandle(pi.Thread)
	return pi.Process, pi.ProcessId, nil
}

// appendEnvVarsToBlock copies a Windows UTF-16 double-NUL-terminated environment block
// and appends extra KEY=VALUE entries.
func appendEnvVarsToBlock(block uintptr, extra []string) []uint16 {
	var out []uint16
	if block != 0 {
		ptr := unsafe.Pointer(block)
		for i := 0; i < 65536; i++ {
			v := *(*uint16)(unsafe.Add(ptr, uintptr(i)*2))
			if v == 0 && i > 0 && out[len(out)-1] == 0 {
				// Reached double-NUL terminator; keep single NUL before appending
				break
			}
			out = append(out, v)
		}
	}
	if len(out) > 0 && out[len(out)-1] != 0 {
		out = append(out, 0)
	}
	for _, kv := range extra {
		out = append(out, utf16.Encode([]rune(kv))...)
		out = append(out, 0)
	}
	out = append(out, 0)
	return out
}
