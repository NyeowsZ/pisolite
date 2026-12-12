package lockdown

import (
	"fmt"
	"runtime"
	"sync"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows/registry"
)

const (
	whKeyboardLL = 13
	wmKeyDown    = 0x0100
	wmSysKeyDown = 0x0104

	vkTab    = 0x09
	vkEscape = 0x1B
	vkLWin   = 0x5B
	vkRWin   = 0x5C
	vkF4     = 0x73
	vkControl = 0x11
	vkShift   = 0x10
	vkMenu    = 0x12 // Alt
	vkLeft    = 0x25
	vkRight   = 0x27

	llkhfAltDown = 0x20
)

var (
	user32                  = syscall.NewLazyDLL("user32.dll")
	procSetWindowsHookExW   = user32.NewProc("SetWindowsHookExW")
	procUnhookWindowsHookEx = user32.NewProc("UnhookWindowsHookEx")
	procCallNextHookEx      = user32.NewProc("CallNextHookEx")
	procGetKeyState         = user32.NewProc("GetKeyState")
	procGetMessageW         = user32.NewProc("GetMessageW")
	procPostThreadMessageW  = user32.NewProc("PostThreadMessageW")
	procGetForegroundWindow = user32.NewProc("GetForegroundWindow")
	procGetWindowThreadPID  = user32.NewProc("GetWindowThreadProcessId")
	procEnumWindows         = user32.NewProc("EnumWindows")
	procIsWindowVisible     = user32.NewProc("IsWindowVisible")
	procSetWindowPos        = user32.NewProc("SetWindowPos")
	procSetForegroundWindow = user32.NewProc("SetForegroundWindow")
	procBringWindowToTop    = user32.NewProc("BringWindowToTop")
	procAttachThreadInput   = user32.NewProc("AttachThreadInput")
	kernel32DLL             = syscall.NewLazyDLL("kernel32.dll")
	procGetCurrentThreadID  = kernel32DLL.NewProc("GetCurrentThreadId")
)

type kbdllHookStruct struct {
	VKCode      uint32
	ScanCode    uint32
	Flags       uint32
	Time        uint32
	DWExtraInfo uintptr
}

// ShouldBlockKey returns true if the keystroke is a Windows shell-escape shortcut.
func ShouldBlockKey(vkCode uint32, altDown, ctrlDown, shiftDown, winDown bool) bool {
	// Block Left/Right Windows key itself
	if vkCode == vkLWin || vkCode == vkRWin {
		return true
	}
	// Alt+Tab, Alt+F4, Alt+Esc
	if altDown && (vkCode == vkTab || vkCode == vkF4 || vkCode == vkEscape) {
		return true
	}
	// Ctrl+Esc, Ctrl+Shift+Esc
	if ctrlDown && vkCode == vkEscape {
		return true
	}
	// Win+Tab, Ctrl+Win+Left/Right
	if winDown && (vkCode == vkTab || vkCode == vkLeft || vkCode == vkRight) {
		return true
	}
	return false
}

func isKeyDown(vk int) bool {
	r, _, _ := procGetKeyState.Call(uintptr(vk))
	return (uint16(r) & 0x8000) != 0
}

// KeyboardBlocker manages the Session 1 WH_KEYBOARD_LL hook (active only while locked).
type KeyboardBlocker struct {
	mu       sync.Mutex
	active   bool
	threadID uint32
	hook     uintptr
}

func NewKeyboardBlocker() *KeyboardBlocker {
	return &KeyboardBlocker{}
}

// Engage installs WH_KEYBOARD_LL on a dedicated locked OS thread.
func (k *KeyboardBlocker) Engage() {
	k.mu.Lock()
	if k.active {
		k.mu.Unlock()
		return
	}
	k.active = true
	k.mu.Unlock()

	go func() {
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()

		tid, _, _ := procGetCurrentThreadID.Call()
		cb := syscall.NewCallback(func(nCode int, wParam uintptr, lParam uintptr) uintptr {
			if nCode >= 0 && (wParam == wmKeyDown || wParam == wmSysKeyDown) {
				info := (*kbdllHookStruct)(unsafe.Pointer(lParam))
				altDown := (info.Flags&llkhfAltDown) != 0 || isKeyDown(vkMenu)
				ctrlDown := isKeyDown(vkControl)
				shiftDown := isKeyDown(vkShift)
				winDown := isKeyDown(vkLWin) || isKeyDown(vkRWin)
				if ShouldBlockKey(info.VKCode, altDown, ctrlDown, shiftDown, winDown) {
					return 1
				}
			}
			r, _, _ := procCallNextHookEx.Call(0, uintptr(nCode), wParam, lParam)
			return r
		})

		hhook, _, _ := procSetWindowsHookExW.Call(whKeyboardLL, cb, 0, 0)
		k.mu.Lock()
		k.threadID = uint32(tid)
		k.hook = hhook
		stillActive := k.active
		k.mu.Unlock()

		if !stillActive {
			if hhook != 0 {
				procUnhookWindowsHookEx.Call(hhook)
			}
			return
		}

		var msg [48]byte
		for {
			r, _, _ := procGetMessageW.Call(uintptr(unsafe.Pointer(&msg[0])), 0, 0, 0)
			if int32(r) <= 0 {
				break
			}
		}

		if hhook != 0 {
			procUnhookWindowsHookEx.Call(hhook)
		}
	}()
}

// Release cleanly unhooks WH_KEYBOARD_LL so gaming has zero hook overhead.
func (k *KeyboardBlocker) Release() {
	k.mu.Lock()
	if !k.active {
		k.mu.Unlock()
		return
	}
	k.active = false
	tid := k.threadID
	k.threadID = 0
	k.mu.Unlock()

	if tid != 0 {
		const wmQuit = 0x0012
		procPostThreadMessageW.Call(uintptr(tid), wmQuit, 0, 0)
	}
}

// ForegroundPID returns the PID owning the current foreground window.
func ForegroundPID() uint32 {
	hwnd, _, _ := procGetForegroundWindow.Call()
	if hwnd == 0 {
		return 0
	}
	var pid uint32
	procGetWindowThreadPID.Call(hwnd, uintptr(unsafe.Pointer(&pid)))
	return pid
}

// AssertForegroundUI ensures a visible window owned by uiPID stays topmost and focused while locked.
func AssertForegroundUI(uiPID uint32) {
	if uiPID == 0 || ForegroundPID() == uiPID {
		return
	}
	var targetHWND uintptr
	cb := syscall.NewCallback(func(hwnd uintptr, lParam uintptr) uintptr {
		vis, _, _ := procIsWindowVisible.Call(hwnd)
		if vis == 0 {
			return 1
		}
		var pid uint32
		procGetWindowThreadPID.Call(hwnd, uintptr(unsafe.Pointer(&pid)))
		if pid == uiPID {
			targetHWND = hwnd
			return 0
		}
		return 1
	})
	procEnumWindows.Call(cb, 0)
	if targetHWND == 0 {
		return
	}

	fgHWND, _, _ := procGetForegroundWindow.Call()
	curTID, _, _ := procGetCurrentThreadID.Call()
	var fgTID uintptr
	if fgHWND != 0 {
		fgTID, _, _ = procGetWindowThreadPID.Call(fgHWND, 0)
		if fgTID != 0 && fgTID != curTID {
			procAttachThreadInput.Call(curTID, fgTID, 1)
		}
	}

	const (
		hwndTopmost = ^uintptr(0) // -1
		swpNoMove   = 0x0002
		swpNoSize   = 0x0001
		swpShow     = 0x0040
	)
	procSetWindowPos.Call(targetHWND, hwndTopmost, 0, 0, 0, 0, swpNoMove|swpNoSize|swpShow)
	procBringWindowToTop.Call(targetHWND)
	procSetForegroundWindow.Call(targetHWND)

	if fgTID != 0 && fgTID != curTID {
		procAttachThreadInput.Call(curTID, fgTID, 0)
	}
}

// SetCADPolicies toggles the 5 Windows Ctrl+Alt+Del escape policies for activeUserSID.
// Always called with locked=false when unlocked or during uninstall.
func SetCADPolicies(activeUserSID string, locked bool) error {
	var val uint32
	if locked {
		val = 1
	}

	var firstErr error
	setVal := func(root registry.Key, subkey, name string, v uint32) {
		k, _, err := registry.CreateKey(root, subkey, registry.SET_VALUE)
		if err != nil {
			if firstErr == nil {
				firstErr = fmt.Errorf("open %s: %w", subkey, err)
			}
			return
		}
		defer k.Close()
		if err := k.SetDWordValue(name, v); err != nil && firstErr == nil {
			firstErr = fmt.Errorf("set %s\\%s: %w", subkey, name, err)
		}
	}

	if activeUserSID != "" {
		sysKey := activeUserSID + `\Software\Microsoft\Windows\CurrentVersion\Policies\System`
		expKey := activeUserSID + `\Software\Microsoft\Windows\CurrentVersion\Policies\Explorer`
		setVal(registry.USERS, sysKey, "DisableTaskMgr", val)
		setVal(registry.USERS, sysKey, "DisableLockWorkstation", val)
		setVal(registry.USERS, sysKey, "DisableChangePassword", val)
		setVal(registry.USERS, expKey, "NoLogoff", val)
	}

	setVal(registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System`, "HideFastUserSwitching", val)
	return firstErr
}

// RestoreAllUserPolicies resets CAD policies to 0 across every loaded hive in HKEY_USERS and HKLM.
func RestoreAllUserPolicies() error {
	k, err := registry.OpenKey(registry.USERS, "", registry.ENUMERATE_SUB_KEYS)
	if err == nil {
		names, _ := k.ReadSubKeyNames(-1)
		k.Close()
		for _, sid := range names {
			if sid == ".DEFAULT" || len(sid) < 6 {
				continue
			}
			_ = SetCADPolicies(sid, false)
		}
	}
	return SetCADPolicies("", false)
}
