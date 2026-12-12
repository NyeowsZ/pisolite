package installer

import (
	"fmt"
	"runtime"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"github.com/pisolite/agent/internal/offline"
)

// PromptOwnerUninstallAuth opens a native Win32 modal dialog requiring TOTP,
// Challenge-Response, or Recovery Password verification before uninstalling a paired PC.
// Returns true only if verification succeeds.
func PromptOwnerUninstallAuth(otpSecret, recoveryHash string) bool {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()

	user32 := syscall.NewLazyDLL("user32.dll")
	gdi32 := syscall.NewLazyDLL("gdi32.dll")
	kernel32 := syscall.NewLazyDLL("kernel32.dll")

	procRegisterClassExW := user32.NewProc("RegisterClassExW")
	procCreateWindowExW := user32.NewProc("CreateWindowExW")
	procDefWindowProcW := user32.NewProc("DefWindowProcW")
	procGetMessageW := user32.NewProc("GetMessageW")
	procTranslateMessage := user32.NewProc("TranslateMessage")
	procDispatchMessageW := user32.NewProc("DispatchMessageW")
	procPostQuitMessage := user32.NewProc("PostQuitMessage")
	procShowWindow := user32.NewProc("ShowWindow")
	procUpdateWindow := user32.NewProc("UpdateWindow")
	procSendMessageW := user32.NewProc("SendMessageW")
	procSetWindowTextW := user32.NewProc("SetWindowTextW")
	procGetWindowTextW := user32.NewProc("GetWindowTextW")
	procGetSystemMetrics := user32.NewProc("GetSystemMetrics")
	procLoadCursorW := user32.NewProc("LoadCursorW")
	procDestroyWindow := user32.NewProc("DestroyWindow")
	procCreateFontW := gdi32.NewProc("CreateFontW")
	procGetModuleHandleW := kernel32.NewProc("GetModuleHandleW")

	const (
		wsOverlapped    = 0x00000000
		wsCaption       = 0x00C00000
		wsSysMenu       = 0x00080000
		wsVisible       = 0x10000000
		wsChild         = 0x40000000
		wsTabStop       = 0x00010000
		wsBorder        = 0x00800000
		wsExClientEdge  = 0x00000200
		bsPushButton    = 0x00000000
		bsDefPushButton = 0x00000001
		bsAutoRadio     = 0x00000009
		esLeft          = 0x0000
		esAutoHScroll   = 0x0080
		wmDestroy       = 0x0002
		wmSetFont       = 0x0030
		wmCommand       = 0x0111
		bmGetCheck      = 0x00F0
		bmSetCheck      = 0x00F1
		bstChecked      = 1
		colorBtnFace    = 15
		idcArrow        = 32512

		idRadTOTP = 201
		idRadChal = 202
		idRadRec  = 203
		idEditVal = 204
		idBtnOK   = 205
		idBtnCan  = 206
	)

	utf16Ptr := func(s string) *uint16 {
		p, _ := syscall.UTF16PtrFromString(s)
		return p
	}

	verifier := offline.NewVerifier(time.Now)
	challengeCode, _, _ := verifier.IssueChallenge()

	var (
		verified  bool
		radTOTP   uintptr
		radChal   uintptr
		radRec    uintptr
		lblPrompt uintptr
		editVal   uintptr
		lblErr    uintptr
	)

	getText := func(h uintptr) string {
		buf := make([]uint16, 256)
		procGetWindowTextW.Call(h, uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
		return strings.TrimSpace(syscall.UTF16ToString(buf))
	}
	isChecked := func(h uintptr) bool {
		r, _, _ := procSendMessageW.Call(h, bmGetCheck, 0, 0)
		return r == bstChecked
	}

	wndProc := func(hwnd uintptr, msg uint32, wParam, lParam uintptr) uintptr {
		switch msg {
		case wmCommand:
			id := wParam & 0xFFFF
			switch id {
			case idRadTOTP:
				procSetWindowTextW.Call(lblPrompt, uintptr(unsafe.Pointer(utf16Ptr("Enter 6-digit Owner TOTP code:"))))
			case idRadChal:
				procSetWindowTextW.Call(lblPrompt, uintptr(unsafe.Pointer(utf16Ptr(fmt.Sprintf("Challenge: %s — Enter response code:", challengeCode)))))
			case idRadRec:
				procSetWindowTextW.Call(lblPrompt, uintptr(unsafe.Pointer(utf16Ptr("Enter Shop Recovery Password:"))))
			case idBtnOK:
				val := getText(editVal)
				var err error
				switch {
				case isChecked(radTOTP):
					err = verifier.VerifyTOTP(otpSecret, val)
				case isChecked(radChal):
					err = verifier.VerifyChallenge(otpSecret, challengeCode, val)
				case isChecked(radRec):
					err = verifier.VerifyRecoveryPassword(recoveryHash, val)
				}
				if err != nil {
					procSetWindowTextW.Call(lblErr, uintptr(unsafe.Pointer(utf16Ptr("Verification failed: "+err.Error()))))
					return 0
				}
				verified = true
				procDestroyWindow.Call(hwnd)
			case idBtnCan:
				procDestroyWindow.Call(hwnd)
			}
			return 0
		case wmDestroy:
			procPostQuitMessage.Call(0)
			return 0
		}
		ret, _, _ := procDefWindowProcW.Call(hwnd, uintptr(msg), wParam, lParam)
		return ret
	}

	type wndClassExW struct {
		cbSize        uint32
		style         uint32
		lpfnWndProc   uintptr
		cbClsExtra    int32
		cbWndExtra    int32
		hInstance     uintptr
		hIcon         uintptr
		hCursor       uintptr
		hbrBackground uintptr
		lpszMenuName  *uint16
		lpszClassName *uint16
		hIconSm       uintptr
	}
	type msgStruct struct {
		hwnd    uintptr
		message uint32
		wParam  uintptr
		lParam  uintptr
		time    uint32
		pt      struct{ x, y int32 }
	}

	hInst, _, _ := procGetModuleHandleW.Call(0)
	cursor, _, _ := procLoadCursorW.Call(0, idcArrow)
	className := utf16Ptr("PisoLiteUninstallAuthClass")

	wc := wndClassExW{
		cbSize:        uint32(unsafe.Sizeof(wndClassExW{})),
		lpfnWndProc:   syscall.NewCallback(wndProc),
		hInstance:     hInst,
		hCursor:       cursor,
		hbrBackground: colorBtnFace + 1,
		lpszClassName: className,
	}
	procRegisterClassExW.Call(uintptr(unsafe.Pointer(&wc)))

	w, h := int32(460), int32(280)
	sx, _, _ := procGetSystemMetrics.Call(0)
	sy, _, _ := procGetSystemMetrics.Call(1)
	x, y := (int32(sx)-w)/2, (int32(sy)-h)/2

	hwnd, _, _ := procCreateWindowExW.Call(
		0,
		uintptr(unsafe.Pointer(className)),
		uintptr(unsafe.Pointer(utf16Ptr("PisoLite — Owner Verification Required"))),
		wsOverlapped|wsCaption|wsSysMenu|wsVisible,
		uintptr(x), uintptr(y), uintptr(w), uintptr(h),
		0, 0, hInst, 0,
	)

	fontSize := int32(-14)
	font, _, _ := procCreateFontW.Call(uintptr(uint32(fontSize)), 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 5, 0, uintptr(unsafe.Pointer(utf16Ptr("Segoe UI"))))
	makeCtrl := func(class, text string, style, exStyle uint32, cx, cy, cw, ch int32, id uintptr) uintptr {
		ctrl, _, _ := procCreateWindowExW.Call(
			uintptr(exStyle), uintptr(unsafe.Pointer(utf16Ptr(class))), uintptr(unsafe.Pointer(utf16Ptr(text))),
			uintptr(wsChild|wsVisible|style), uintptr(cx), uintptr(cy), uintptr(cw), uintptr(ch),
			hwnd, id, hInst, 0,
		)
		procSendMessageW.Call(ctrl, wmSetFont, font, 1)
		return ctrl
	}

	makeCtrl("STATIC", "This PC is paired to a PisoLite shop. Verify owner credentials to uninstall:", 0, 0, 18, 16, 410, 22, 0)
	radTOTP = makeCtrl("BUTTON", "Owner TOTP (6-digit)", bsAutoRadio|wsTabStop, 0, 18, 46, 150, 22, idRadTOTP)
	radChal = makeCtrl("BUTTON", "Challenge-Response", bsAutoRadio|wsTabStop, 0, 174, 46, 140, 22, idRadChal)
	radRec = makeCtrl("BUTTON", "Recovery Password", bsAutoRadio|wsTabStop, 0, 318, 46, 130, 22, idRadRec)
	procSendMessageW.Call(radTOTP, bmSetCheck, bstChecked, 0)

	lblPrompt = makeCtrl("STATIC", "Enter 6-digit Owner TOTP code:", 0, 0, 18, 82, 410, 22, 0)
	editVal = makeCtrl("EDIT", "", esLeft|esAutoHScroll|wsBorder|wsTabStop, wsExClientEdge, 18, 108, 408, 26, idEditVal)
	lblErr = makeCtrl("STATIC", "", 0, 0, 18, 144, 408, 36, 0)

	makeCtrl("BUTTON", "Verify & Uninstall", bsDefPushButton|wsTabStop, 0, 198, 196, 124, 30, idBtnOK)
	makeCtrl("BUTTON", "Cancel", bsPushButton|wsTabStop, 0, 330, 196, 96, 30, idBtnCan)

	procShowWindow.Call(hwnd, 5)
	procUpdateWindow.Call(hwnd)

	var m msgStruct
	for {
		r, _, _ := procGetMessageW.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
		if int32(r) <= 0 {
			break
		}
		procTranslateMessage.Call(uintptr(unsafe.Pointer(&m)))
		procDispatchMessageW.Call(uintptr(unsafe.Pointer(&m)))
	}
	return verified
}
