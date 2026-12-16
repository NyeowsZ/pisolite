package main

import (
	"fmt"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"unsafe"

	"github.com/pisolite/agent/internal/config"
	"github.com/pisolite/agent/internal/installer"
)


type wizardState struct {
	hwnd       uintptr
	hInst      uintptr
	hIconBig   uintptr
	hIconSmall uintptr
	brushWhite uintptr
	brushBody  uintptr
	fontNormal uintptr
	fontBold   uintptr
	fontMono   uintptr

	mu         sync.Mutex
	step       int // 0=PreFlight, 1=Customize, 2=Installing, 3=Complete
	report     installer.PreFlightReport
	checking   bool
	installing bool
	installOK  bool
	logLines   []string

	// Header & Footer
	imgLogo    uintptr
	lblTitle   uintptr
	lblSub     uintptr
	sepTop     uintptr
	sepBottom  uintptr
	btnRecheck uintptr
	btnBack    uintptr
	btnNext    uintptr
	btnCancel  uintptr

	// Step 0: Pre-flight
	editPreFlight uintptr
	chkFreeze     uintptr

	// Step 1: Customize
	lblDir      uintptr
	editDir     uintptr
	btnBrowse   uintptr
	lblOpts     uintptr
	chkService  uintptr
	chkUninst   uintptr
	chkWebView2 uintptr
	chkStartSvc uintptr

	// Step 2 & 3: Progress / Log
	progressBar uintptr
	editLog     uintptr
}

var activeWizard *wizardState


func runWizardGUI() int {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()

	icc := initCommonControlsExStruct{dwSize: uint32(unsafe.Sizeof(initCommonControlsExStruct{})), dwICC: 0x00000020}
	procInitCommonControlsEx.Call(uintptr(unsafe.Pointer(&icc)))

	hInst, _, _ := procGetModuleHandleW.Call(0)
	cursor, _, _ := procLoadCursorW.Call(0, idcArrow)
	bigIcon, smallIcon := loadEmbeddedIcons()

	brushWhite, _, _ := procCreateSolidBrush.Call(0x00FFFFFF)
	brushBody, _, _ := procCreateSolidBrush.Call(0x00F5F5F5)

	w := &wizardState{
		hInst:      hInst,
		hIconBig:   bigIcon,
		hIconSmall: smallIcon,
		brushWhite: brushWhite,
		brushBody:  brushBody,
		step:       0,
	}
	activeWizard = w

	className := utf16Ptr("PisoLiteSetupWizardClass")
	wc := wndClassExW{
		cbSize:        uint32(unsafe.Sizeof(wndClassExW{})),
		lpfnWndProc:   syscall.NewCallback(wizardWndProc),
		hInstance:     hInst,
		hIcon:         bigIcon,
		hCursor:       cursor,
		hbrBackground: brushBody,
		lpszClassName: className,
		hIconSm:       smallIcon,
	}
	procRegisterClassExW.Call(uintptr(unsafe.Pointer(&wc)))

	width, height := int32(620), int32(470)
	sx, _, _ := procGetSystemMetrics.Call(smCxScreen)
	sy, _, _ := procGetSystemMetrics.Call(smCyScreen)
	x := (int32(sx) - width) / 2
	y := (int32(sy) - height) / 2

	hwnd, _, _ := procCreateWindowExW.Call(
		0,
		uintptr(unsafe.Pointer(className)),
		uintptr(unsafe.Pointer(utf16Ptr("PisoLite PC Agent Setup"))),
		wsOverlapped|wsCaption|wsSysMenu|wsMinimizeBox|wsVisible,
		uintptr(x), uintptr(y), uintptr(width), uintptr(height),
		0, 0, hInst, 0,
	)
	w.hwnd = hwnd
	if bigIcon != 0 {
		procSendMessageW.Call(hwnd, wmSetIcon, 1, bigIcon)
	}
	if smallIcon != 0 {
		procSendMessageW.Call(hwnd, wmSetIcon, 0, smallIcon)
	}

	w.initControls()
	w.showStep(0)
	w.runPreFlightAsync()

	procShowWindow.Call(hwnd, swShow)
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
	if w.installOK {
		return 0
	}
	return 1
}

func (w *wizardState) createFont(size int32, weight int32, face string) uintptr {
	f, _, _ := procCreateFontW.Call(
		uintptr(uint32(-size)), 0, 0, 0, uintptr(weight),
		0, 0, 0, 1, 0, 0, 5, 0,
		uintptr(unsafe.Pointer(utf16Ptr(face))),
	)
	return f
}

func (w *wizardState) makeCtrl(class, text string, style, exStyle uint32, x, y, cw, ch int32, id uintptr, font uintptr) uintptr {
	h, _, _ := procCreateWindowExW.Call(
		uintptr(exStyle),
		uintptr(unsafe.Pointer(utf16Ptr(class))),
		uintptr(unsafe.Pointer(utf16Ptr(text))),
		uintptr(wsChild|style),
		uintptr(x), uintptr(y), uintptr(cw), uintptr(ch),
		w.hwnd, id, w.hInst, 0,
	)
	if font != 0 {
		procSendMessageW.Call(h, wmSetFont, font, 1)
	}
	return h
}

func (w *wizardState) initControls() {
	w.fontNormal = w.createFont(14, 400, "Segoe UI")
	w.fontBold = w.createFont(19, 700, "Segoe UI")
	w.fontMono = w.createFont(13, 400, "Consolas")

	// White Header Banner (y = 0..76)
	w.imgLogo = w.makeCtrl("STATIC", "", wsVisible|ssIcon, 0, 20, 18, 40, 40, 0, 0)
	if w.hIconBig != 0 {
		procSendMessageW.Call(w.imgLogo, stmSetIcon, w.hIconBig, 0)
	}
	w.lblTitle = w.makeCtrl("STATIC", "PisoLite PC Agent Setup", wsVisible, 0, 72, 15, 510, 26, 0, w.fontBold)
	w.lblSub = w.makeCtrl("STATIC", fmt.Sprintf("Cloud API: %s", defaultAPIBaseURL), wsVisible, 0, 72, 43, 510, 20, 0, w.fontNormal)
	w.sepTop = w.makeCtrl("STATIC", "", wsVisible|ssEtchedHorz, 0, 0, 76, 620, 2, 0, 0)

	// Step 0: Pre-flight
	w.editPreFlight = w.makeCtrl("EDIT", "Running pre-flight system checks...",
		esMultiline|esReadOnly|esAutoVScroll|wsVScroll|wsBorder, wsExClientEdge,
		20, 94, 564, 224, 0, w.fontMono)
	w.chkFreeze = w.makeCtrl("BUTTON",
		"I confirm this PC is currently THAWED",
		bsAutoCheckBox|wsTabStop, 0, 20, 326, 564, 24, idChkFreeze, w.fontNormal)

	// Step 1: Customize
	w.lblDir = w.makeCtrl("STATIC", "Destination Folder:", 0, 0, 20, 98, 220, 20, 0, w.fontNormal)
	w.editDir = w.makeCtrl("EDIT", config.DefaultInstallDir,
		esLeft|esAutoHScroll|wsBorder|wsTabStop, wsExClientEdge,
		20, 122, 466, 26, idEditDir, w.fontNormal)
	w.btnBrowse = w.makeCtrl("BUTTON", "Browse...", bsPushButton|wsTabStop, 0, 494, 121, 90, 28, idBtnBrowse, w.fontNormal)

	w.lblOpts = w.makeCtrl("STATIC", "Installation Options:", 0, 0, 20, 168, 250, 20, 0, w.fontNormal)
	w.chkService = w.makeCtrl("BUTTON", "Register PisoLite Windows Service (auto-start on boot)", bsAutoCheckBox|wsTabStop, 0, 20, 196, 540, 24, idChkService, w.fontNormal)
	w.chkUninst = w.makeCtrl("BUTTON", "Register in Windows Apps & Features (Add/Remove Programs)", bsAutoCheckBox|wsTabStop, 0, 20, 226, 540, 24, idChkUninst, w.fontNormal)
	w.chkWebView2 = w.makeCtrl("BUTTON", "Install Microsoft Edge WebView2 Runtime if missing", bsAutoCheckBox|wsTabStop, 0, 20, 256, 540, 24, idChkWebView2, w.fontNormal)
	w.chkStartSvc = w.makeCtrl("BUTTON", "Start PisoLite service immediately after installation", bsAutoCheckBox|wsTabStop, 0, 20, 286, 540, 24, idChkStartSvc, w.fontNormal)

	procSendMessageW.Call(w.chkService, bmSetCheck, bstChecked, 0)
	procSendMessageW.Call(w.chkUninst, bmSetCheck, bstChecked, 0)
	procSendMessageW.Call(w.chkWebView2, bmSetCheck, bstChecked, 0)
	procSendMessageW.Call(w.chkStartSvc, bmSetCheck, bstChecked, 0)

	// Step 2 & 3: Progress + Log
	w.progressBar = w.makeCtrl("msctls_progress32", "", 0, 0, 20, 96, 564, 22, 0, 0)
	procSendMessageW.Call(w.progressBar, pbmSetRange, 0, (100<<16)|0)
	w.editLog = w.makeCtrl("EDIT", "",
		esMultiline|esReadOnly|esAutoVScroll|wsVScroll|wsBorder, wsExClientEdge,
		20, 128, 564, 222, 0, w.fontMono)

	// Footer separator & buttons
	w.sepBottom = w.makeCtrl("STATIC", "", wsVisible|ssEtchedHorz, 0, 0, 368, 620, 2, 0, 0)
	w.btnRecheck = w.makeCtrl("BUTTON", "Re-check", bsPushButton|wsVisible|wsTabStop, 0, 20, 382, 92, 30, idBtnRecheck, w.fontNormal)
	w.btnBack = w.makeCtrl("BUTTON", "< Back", bsPushButton|wsVisible|wsTabStop, 0, 294, 382, 90, 30, idBtnBack, w.fontNormal)
	w.btnNext = w.makeCtrl("BUTTON", "Next >", bsDefPushButton|wsVisible|wsTabStop, 0, 392, 382, 90, 30, idBtnNext, w.fontNormal)
	w.btnCancel = w.makeCtrl("BUTTON", "Cancel", bsPushButton|wsVisible|wsTabStop, 0, 492, 382, 90, 30, idBtnCancel, w.fontNormal)
}

func (w *wizardState) runPreFlightAsync() {
	w.mu.Lock()
	if w.checking {
		w.mu.Unlock()
		return
	}
	w.checking = true
	w.mu.Unlock()

	procSetWindowTextW.Call(w.editPreFlight, uintptr(unsafe.Pointer(utf16Ptr("Running pre-flight system checks..."))))
	enableCtrl(w.btnNext, false)
	enableCtrl(w.btnRecheck, false)

	go func() {
		rep := installer.RunPreFlight(buildPreFlightOpts(false))
		w.mu.Lock()
		w.report = rep
		w.checking = false
		w.mu.Unlock()
		procPostMessageW.Call(w.hwnd, wmPreFlightDone, 0, 0)
	}()
}


func (w *wizardState) showStep(step int) {
	w.step = step

	w.mu.Lock()
	freezeDetected := w.report.FreezeDetected
	w.mu.Unlock()

	showCtrl(w.editPreFlight, step == 0)
	showCtrl(w.chkFreeze, step == 0 && freezeDetected)
	showCtrl(w.btnRecheck, step == 0)

	showCtrl(w.lblDir, step == 1)
	showCtrl(w.editDir, step == 1)
	showCtrl(w.btnBrowse, step == 1)
	showCtrl(w.lblOpts, step == 1)
	showCtrl(w.chkService, step == 1)
	showCtrl(w.chkUninst, step == 1)
	showCtrl(w.chkWebView2, step == 1)
	showCtrl(w.chkStartSvc, step == 1)

	showCtrl(w.progressBar, step == 2 || step == 3)
	showCtrl(w.editLog, step == 2 || step == 3)

	switch step {
	case 0:
		procSetWindowTextW.Call(w.lblTitle, uintptr(unsafe.Pointer(utf16Ptr("Step 1 of 3 — Pre-Flight System Check"))))
		procSetWindowTextW.Call(w.btnNext, uintptr(unsafe.Pointer(utf16Ptr("Next >"))))
		enableCtrl(w.btnBack, false)
		w.updateStep0NextEnabled()
		enableCtrl(w.btnCancel, true)
	case 1:
		procSetWindowTextW.Call(w.lblTitle, uintptr(unsafe.Pointer(utf16Ptr("Step 2 of 3 — Customize Installation"))))
		procSetWindowTextW.Call(w.btnNext, uintptr(unsafe.Pointer(utf16Ptr("Install"))))
		enableCtrl(w.btnBack, true)
		enableCtrl(w.btnNext, true)
		enableCtrl(w.btnCancel, true)
	case 2:
		procSetWindowTextW.Call(w.lblTitle, uintptr(unsafe.Pointer(utf16Ptr("Step 3 of 3 — Installing PisoLite..."))))
		enableCtrl(w.btnBack, false)
		enableCtrl(w.btnNext, false)
		enableCtrl(w.btnCancel, false)
		w.startInstall()
	case 3:
		if w.installOK {
			procSetWindowTextW.Call(w.lblTitle, uintptr(unsafe.Pointer(utf16Ptr("Installation Complete"))))
		} else {
			procSetWindowTextW.Call(w.lblTitle, uintptr(unsafe.Pointer(utf16Ptr("Installation Failed"))))
		}
		procSetWindowTextW.Call(w.btnNext, uintptr(unsafe.Pointer(utf16Ptr("Finish"))))
		enableCtrl(w.btnBack, false)
		enableCtrl(w.btnNext, true)
		enableCtrl(w.btnCancel, false)
	}
}

func (w *wizardState) updateStep0NextEnabled() {
	w.mu.Lock()
	checking := w.checking
	rep := w.report
	w.mu.Unlock()

	if checking {
		enableCtrl(w.btnNext, false)
		return
	}
	canProceed := !rep.HasBlockingFailures()
	if canProceed && rep.FreezeDetected && !isChecked(w.chkFreeze) {
		canProceed = false
	}
	enableCtrl(w.btnNext, canProceed)
}

func (w *wizardState) browseFolder() {
	display := make([]uint16, 260)
	bi := browseInfoW{
		hwndOwner:      w.hwnd,
		pszDisplayName: &display[0],
		lpszTitle:      utf16Ptr("Select PisoLite Installation Folder"),
		ulFlags:        0x00000041,
	}
	pidl, _, _ := procSHBrowseForFolderW.Call(uintptr(unsafe.Pointer(&bi)))
	if pidl != 0 {
		defer procCoTaskMemFree.Call(pidl)
		pathBuf := make([]uint16, 260)
		ok, _, _ := procSHGetPathFromIDListW.Call(pidl, uintptr(unsafe.Pointer(&pathBuf[0])))
		if ok != 0 {
			procSetWindowTextW.Call(w.editDir, uintptr(unsafe.Pointer(&pathBuf[0])))
		}
	}
}


func wizardWndProc(hwnd uintptr, msg uint32, wParam, lParam uintptr) uintptr {
	w := activeWizard
	switch msg {
	case wmPaint:
		if w != nil {
			var ps paintStruct
			hdc, _, _ := procBeginPaint.Call(hwnd, uintptr(unsafe.Pointer(&ps)))
			hdr := rectStruct{left: 0, top: 0, right: 620, bottom: 76}
			procFillRect.Call(hdc, uintptr(unsafe.Pointer(&hdr)), w.brushWhite)
			procEndPaint.Call(hwnd, uintptr(unsafe.Pointer(&ps)))
			return 0
		}
	case wmCtlColorStatic:
		if w != nil {
			ctrl := lParam
			hdc := wParam
			procSetBkMode.Call(hdc, transparent)
			if ctrl == w.lblTitle || ctrl == w.lblSub || ctrl == w.imgLogo {
				if ctrl == w.lblSub {
					procSetTextColor.Call(hdc, 0x00666666)
				}
				return w.brushWhite
			}
			return w.brushBody
		}
	case wmCommand:
		id := wParam & 0xFFFF
		switch id {
		case idBtnRecheck:
			if w != nil && w.step == 0 {
				w.runPreFlightAsync()
			}
		case idChkFreeze:
			if w != nil && w.step == 0 {
				w.updateStep0NextEnabled()
			}
		case idBtnBrowse:
			if w != nil {
				w.browseFolder()
			}
		case idBtnBack:
			if w != nil && w.step == 1 {
				w.showStep(0)
			}
		case idBtnNext:
			if w != nil {
				switch w.step {
				case 0:
					w.showStep(1)
				case 1:
					w.showStep(2)
				case 3:
					procDestroyWindow.Call(hwnd)
				}
			}
		case idBtnCancel:
			if w != nil {
				w.mu.Lock()
				busy := w.installing
				w.mu.Unlock()
				if !busy {
					procDestroyWindow.Call(hwnd)
				}
			}
		}
		return 0
	case wmPreFlightDone:
		if w != nil {
			w.mu.Lock()
			rep := w.report
			w.mu.Unlock()
			var sb strings.Builder
			for _, c := range rep.Checks {
				sb.WriteString(fmt.Sprintf("[%s] %s: %s\r\n", c.Status, c.Name, c.Message))
			}
			procSetWindowTextW.Call(w.editPreFlight, uintptr(unsafe.Pointer(utf16Ptr(sb.String()))))
			if rep.FreezeDetected {
				procSetWindowTextW.Call(w.chkFreeze, uintptr(unsafe.Pointer(utf16Ptr(
					fmt.Sprintf("I confirm this PC is currently THAWED (%s detected)", rep.FreezeToolName),
				))))
				showCtrl(w.chkFreeze, w.step == 0)
			} else {
				showCtrl(w.chkFreeze, false)
			}
			enableCtrl(w.btnRecheck, true)
			w.updateStep0NextEnabled()
		}
		return 0
	case wmInstallLog:
		if w != nil {
			w.mu.Lock()
			text := strings.Join(w.logLines, "\r\n")
			w.mu.Unlock()
			procSetWindowTextW.Call(w.editLog, uintptr(unsafe.Pointer(utf16Ptr(text))))
		}
		return 0
	case wmInstallProg:
		if w != nil {
			procSendMessageW.Call(w.progressBar, pbmSetPos, wParam, 0)
		}
		return 0
	case wmInstallDone:
		if w != nil {
			w.installOK = wParam == 1
			w.showStep(3)
		}
		return 0
	case wmClose:
		if w != nil {
			w.mu.Lock()
			busy := w.installing
			w.mu.Unlock()
			if busy {
				return 0
			}
		}
		procDestroyWindow.Call(hwnd)
		return 0
	case wmDestroy:
		procPostQuitMessage.Call(0)
		return 0
	}
	ret, _, _ := procDefWindowProcW.Call(hwnd, uintptr(msg), wParam, lParam)
	return ret
}
