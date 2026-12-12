package cleanup

import (
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

var protectedExeNames = map[string]bool{
	"explorer.exe":                 true,
	"dwm.exe":                      true,
	"sihost.exe":                   true,
	"ctfmon.exe":                   true,
	"searchhost.exe":               true,
	"startmenuexperiencehost.exe":  true,
	"shellexperiencehost.exe":      true,
	"applicationframehost.exe":     true,
	"textinputhost.exe":            true,
	"runtimebroker.exe":            true,
	"dfserv.exe":                   true,
	"frzstate2k.exe":               true,
	"df5serv.exe":                  true,
	"pisolite-agent.exe":           true,
	"pisolite-ui.exe":              true,
	"msedgewebview2.exe":           true,
}

var protectedPrefixes = []string{
	"shadowdefender",
	"raxco",
}

// IsProtectedProcess returns true if the executable path must NEVER be closed or terminated.
func IsProtectedProcess(exePath string) bool {
	if strings.TrimSpace(exePath) == "" {
		return true
	}
	norm := strings.ToLower(strings.ReplaceAll(strings.TrimSpace(exePath), "/", `\`))
	if strings.HasPrefix(norm, `c:\windows\`) {
		return true
	}
	base := strings.ToLower(filepath.Base(norm))
	if protectedExeNames[base] {
		return true
	}
	for _, p := range protectedPrefixes {
		if strings.HasPrefix(base, p) {
			return true
		}
	}
	return false
}

var (
	user32                  = syscall.NewLazyDLL("user32.dll")
	kernel32                = syscall.NewLazyDLL("kernel32.dll")
	advapi32                = syscall.NewLazyDLL("advapi32.dll")
	procEnumWindows         = user32.NewProc("EnumWindows")
	procIsWindowVisible     = user32.NewProc("IsWindowVisible")
	procGetWindowTextLenW   = user32.NewProc("GetWindowTextLengthW")
	procGetWindowThreadPID  = user32.NewProc("GetWindowThreadProcessId")
	procPostMessageW        = user32.NewProc("PostMessageW")
	procOpenProcess         = kernel32.NewProc("OpenProcess")
	procQueryFullProcImageW = kernel32.NewProc("QueryFullProcessImageNameW")
	procTerminateProcess    = kernel32.NewProc("TerminateProcess")
	procCloseHandle         = kernel32.NewProc("CloseHandle")
	procInitiateShutdownExW = advapi32.NewProc("InitiateSystemShutdownExW")
)

const (
	wmClose                  = 0x0010
	processQueryLimitedInfo  = 0x1000
	processTerminate         = 0x0001
	gracefulCloseWaitTimeout = 4 * time.Second
)

func queryProcessImagePath(pid uint32) string {
	h, _, _ := procOpenProcess.Call(processQueryLimitedInfo, 0, uintptr(pid))
	if h == 0 {
		return ""
	}
	defer procCloseHandle.Call(h)

	buf := make([]uint16, 1024)
	size := uint32(len(buf))
	r, _, _ := procQueryFullProcImageW.Call(h, 0, uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&size)))
	if r == 0 {
		return ""
	}
	return syscall.UTF16ToString(buf[:size])
}

// RunSafeCleanup closes eligible visible user windows gracefully (WM_CLOSE -> 4s -> TerminateProcess).
func RunSafeCleanup(selfPID, uiPID uint32) {
	type targetWin struct {
		hwnd uintptr
		pid  uint32
	}
	var targets []targetWin
	seenPIDs := make(map[uint32]bool)

	cb := syscall.NewCallback(func(hwnd uintptr, lParam uintptr) uintptr {
		vis, _, _ := procIsWindowVisible.Call(hwnd)
		if vis == 0 {
			return 1
		}
		tlen, _, _ := procGetWindowTextLenW.Call(hwnd)
		if tlen == 0 {
			return 1
		}
		var pid uint32
		procGetWindowThreadPID.Call(hwnd, uintptr(unsafe.Pointer(&pid)))
		if pid == 0 || pid == selfPID || pid == uiPID {
			return 1
		}
		exePath := queryProcessImagePath(pid)
		if IsProtectedProcess(exePath) {
			return 1
		}
		targets = append(targets, targetWin{hwnd: hwnd, pid: pid})
		seenPIDs[pid] = true
		return 1
	})

	procEnumWindows.Call(cb, 0)
	if len(targets) == 0 {
		return
	}

	// Step 3: Graceful WM_CLOSE first
	for _, t := range targets {
		procPostMessageW.Call(t.hwnd, wmClose, 0, 0)
	}

	time.Sleep(gracefulCloseWaitTimeout)

	// Step 4: Targeted TerminateProcess only for PIDs still alive
	for pid := range seenPIDs {
		h, _, _ := procOpenProcess.Call(processTerminate, 0, uintptr(pid))
		if h != 0 {
			procTerminateProcess.Call(h, 1)
			procCloseHandle.Call(h)
		}
	}
}

// InitiatePowerAction triggers a clean Windows restart or shutdown via InitiateSystemShutdownExW.
func InitiatePowerAction(reboot bool) error {
	var rebootFlag uintptr
	if reboot {
		rebootFlag = 1
	}
	msg, _ := syscall.UTF16PtrFromString("PisoLite remote power command")
	r, _, err := procInitiateShutdownExW.Call(
		0,
		uintptr(unsafe.Pointer(msg)),
		5,
		1,
		rebootFlag,
		0,
	)
	if r == 0 {
		return err
	}
	return nil
}
