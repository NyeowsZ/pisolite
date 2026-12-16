package main

import (
	"fmt"
	"strings"

	"github.com/pisolite/agent/internal/config"
	"github.com/pisolite/agent/internal/installer"
)

func (w *wizardState) startInstall() {
	w.mu.Lock()
	if w.installing {
		w.mu.Unlock()
		return
	}
	w.installing = true
	w.logLines = nil
	rep := w.report
	w.mu.Unlock()

	installDir := strings.TrimSpace(getText(w.editDir))
	if installDir == "" {
		installDir = config.DefaultInstallDir
	}
	doService := isChecked(w.chkService)
	doUninst := isChecked(w.chkUninst)
	doWebView2 := isChecked(w.chkWebView2)
	doStartSvc := isChecked(w.chkStartSvc)

	postLog := func(msg string) {
		w.mu.Lock()
		w.logLines = append(w.logLines, msg)
		w.mu.Unlock()
		procPostMessageW.Call(w.hwnd, wmInstallLog, 0, 0)
	}
	postProg := func(pct uintptr) {
		procPostMessageW.Call(w.hwnd, wmInstallProg, pct, 0)
	}
	fail := func(msg string) {
		postLog(msg)
		procPostMessageW.Call(w.hwnd, wmInstallDone, 0, 0)
	}
	failRollback := func(err error) {
		installer.RollbackCleanInstall(rep.ExistingSvc, installDir)
		fail("ERROR (rolled back): " + err.Error())
	}

	go func() {
		defer func() {
			w.mu.Lock()
			w.installing = false
			w.mu.Unlock()
		}()

		postProg(10)
		postLog("[1/5] Stopping any running PisoLite service or processes...")
		installer.StopExistingProcesses()

		if freeBytes, err := installer.FreeDiskSpaceBytes(installDir); err == nil && freeBytes < 200*1024*1024 {
			fail(fmt.Sprintf("ERROR: Insufficient disk space on %s (%d MB free, need at least 200 MB).", installDir, freeBytes/(1024*1024)))
			return
		}

		postProg(25)
		if doWebView2 && !rep.WebView2OK {
			postLog("[2/5] Installing Microsoft Edge WebView2 Runtime...")
			if err := installer.InstallWebView2(embeddedWebView2); err != nil {
				fail("ERROR: " + err.Error())
				return
			}
		} else {
			postLog("[2/5] Edge WebView2 Runtime already installed (or skipped).")
		}

		postProg(50)
		postLog(fmt.Sprintf("[3/5] Extracting binaries to %s...", installDir))
		if err := installer.ExtractBinaries(installDir, embeddedAgent, embeddedUI); err != nil {
			fail("ERROR: " + err.Error())
			return
		}

		postProg(75)
		if doService {
			postLog("[4/5] Registering PisoLite Windows Service...")
			if err := installer.RegisterService(installDir); err != nil {
				failRollback(err)
				return
			}
		} else {
			postLog("[4/5] Skipping Windows Service registration (unchecked).")
		}
		if doUninst {
			if err := installer.RegisterUninstallEntry(installDir); err != nil {
				failRollback(err)
				return
			}
		}

		postProg(90)
		if doService && doStartSvc {
			postLog("[5/5] Starting PisoLite Windows Service...")
			if err := installer.StartService(); err != nil {
				failRollback(err)
				return
			}
		} else {
			postLog("[5/5] Skipping service start (unchecked).")
		}

		postProg(100)
		postLog("")
		postLog("PisoLite installation completed successfully!")
		procPostMessageW.Call(w.hwnd, wmInstallDone, 1, 0)
	}()
}
