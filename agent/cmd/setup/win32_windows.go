package main

import (
	"os"
	"path/filepath"
	"syscall"
	"unsafe"
)

var (
	user32   = syscall.NewLazyDLL("user32.dll")
	gdi32    = syscall.NewLazyDLL("gdi32.dll")
	comctl32 = syscall.NewLazyDLL("comctl32.dll")
	shell32  = syscall.NewLazyDLL("shell32.dll")
	ole32    = syscall.NewLazyDLL("ole32.dll")
	kernel32 = syscall.NewLazyDLL("kernel32.dll")

	procRegisterClassExW     = user32.NewProc("RegisterClassExW")
	procCreateWindowExW      = user32.NewProc("CreateWindowExW")
	procDefWindowProcW       = user32.NewProc("DefWindowProcW")
	procGetMessageW          = user32.NewProc("GetMessageW")
	procTranslateMessage     = user32.NewProc("TranslateMessage")
	procDispatchMessageW     = user32.NewProc("DispatchMessageW")
	procPostQuitMessage      = user32.NewProc("PostQuitMessage")
	procShowWindow           = user32.NewProc("ShowWindow")
	procUpdateWindow         = user32.NewProc("UpdateWindow")
	procSendMessageW         = user32.NewProc("SendMessageW")
	procPostMessageW         = user32.NewProc("PostMessageW")
	procSetWindowTextW       = user32.NewProc("SetWindowTextW")
	procGetWindowTextW       = user32.NewProc("GetWindowTextW")
	procEnableWindow         = user32.NewProc("EnableWindow")
	procGetSystemMetrics     = user32.NewProc("GetSystemMetrics")
	procLoadCursorW          = user32.NewProc("LoadCursorW")
	procLoadImageW           = user32.NewProc("LoadImageW")
	procDestroyWindow        = user32.NewProc("DestroyWindow")
	procBeginPaint           = user32.NewProc("BeginPaint")
	procEndPaint             = user32.NewProc("EndPaint")
	procFillRect             = user32.NewProc("FillRect")
	procCreateFontW          = gdi32.NewProc("CreateFontW")
	procCreateSolidBrush     = gdi32.NewProc("CreateSolidBrush")
	procSetBkMode            = gdi32.NewProc("SetBkMode")
	procSetTextColor         = gdi32.NewProc("SetTextColor")
	procInitCommonControlsEx = comctl32.NewProc("InitCommonControlsEx")
	procSHBrowseForFolderW   = shell32.NewProc("SHBrowseForFolderW")
	procSHGetPathFromIDListW = shell32.NewProc("SHGetPathFromIDListW")
	procCoTaskMemFree        = ole32.NewProc("CoTaskMemFree")
	procGetModuleHandleW     = kernel32.NewProc("GetModuleHandleW")
)

const (
	wsOverlapped  = 0x00000000
	wsCaption     = 0x00C00000
	wsSysMenu     = 0x00080000
	wsMinimizeBox = 0x00020000
	wsVisible     = 0x10000000
	wsChild       = 0x40000000
	wsTabStop     = 0x00010000
	wsBorder      = 0x00800000
	wsVScroll     = 0x00200000

	wsExClientEdge = 0x00000200

	bsPushButton    = 0x00000000
	bsDefPushButton = 0x00000001
	bsAutoCheckBox  = 0x00000003

	ssIcon       = 0x00000003
	ssEtchedHorz = 0x00000010

	esLeft        = 0x0000
	esMultiline   = 0x0004
	esAutoHScroll = 0x0080
	esAutoVScroll = 0x0040
	esReadOnly    = 0x0800

	wmDestroy        = 0x0002
	wmPaint          = 0x000F
	wmClose          = 0x0010
	wmSetFont        = 0x0030
	wmSetIcon        = 0x0080
	wmCommand        = 0x0111
	wmCtlColorStatic = 0x0138
	wmApp            = 0x8000

	stmSetIcon = 0x0170

	wmPreFlightDone = wmApp + 1
	wmInstallLog    = wmApp + 2
	wmInstallProg   = wmApp + 3
	wmInstallDone   = wmApp + 4

	bmGetCheck = 0x00F0
	bmSetCheck = 0x00F1
	bstChecked = 1

	pbmSetRange = 0x0401
	pbmSetPos   = 0x0402

	swShow = 5
	swHide = 0

	colorBtnFace   = 15
	idcArrow       = 32512
	imageIcon      = 1
	lrLoadFromFile = 0x00000010
	transparent    = 1

	smCxScreen = 0
	smCyScreen = 1

	idBtnBack     = 101
	idBtnNext     = 102
	idBtnCancel   = 103
	idChkFreeze   = 104
	idEditDir     = 105
	idBtnBrowse   = 106
	idChkService  = 107
	idChkUninst   = 108
	idChkWebView2 = 109
	idChkStartSvc = 110
	idBtnRecheck  = 111
)

type rectStruct struct {
	left, top, right, bottom int32
}

type paintStruct struct {
	hdc         uintptr
	fErase      int32
	rcPaint     rectStruct
	fRestore    int32
	fIncUpdate  int32
	rgbReserved [32]byte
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

type initCommonControlsExStruct struct {
	dwSize uint32
	dwICC  uint32
}

type browseInfoW struct {
	hwndOwner      uintptr
	pidlRoot       uintptr
	pszDisplayName *uint16
	lpszTitle      *uint16
	ulFlags        uint32
	lpfn           uintptr
	lParam         uintptr
	iImage         int32
}

func utf16Ptr(s string) *uint16 {
	p, _ := syscall.UTF16PtrFromString(s)
	return p
}

func loadEmbeddedIcons() (bigIcon, smallIcon uintptr) {
	if len(embeddedIconICO) == 0 {
		return 0, 0
	}
	tmp := filepath.Join(os.TempDir(), "pisolite-setup-icon.ico")
	if err := os.WriteFile(tmp, embeddedIconICO, 0o644); err != nil {
		return 0, 0
	}
	defer os.Remove(tmp)

	p := uintptr(unsafe.Pointer(utf16Ptr(tmp)))
	bigIcon, _, _ = procLoadImageW.Call(0, p, imageIcon, 40, 40, lrLoadFromFile)
	smallIcon, _, _ = procLoadImageW.Call(0, p, imageIcon, 16, 16, lrLoadFromFile)
	return bigIcon, smallIcon
}

func showCtrl(h uintptr, visible bool) {
	if visible {
		procShowWindow.Call(h, swShow)
	} else {
		procShowWindow.Call(h, swHide)
	}
}

func enableCtrl(h uintptr, enabled bool) {
	if enabled {
		procEnableWindow.Call(h, 1)
	} else {
		procEnableWindow.Call(h, 0)
	}
}

func isChecked(h uintptr) bool {
	r, _, _ := procSendMessageW.Call(h, bmGetCheck, 0, 0)
	return r == bstChecked
}

func getText(h uintptr) string {
	buf := make([]uint16, 1024)
	procGetWindowTextW.Call(h, uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	return syscall.UTF16ToString(buf)
}
