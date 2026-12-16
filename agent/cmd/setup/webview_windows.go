package main

import (
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"github.com/jchv/go-webview2"
	"github.com/pisolite/agent/internal/config"
	"github.com/pisolite/agent/internal/installer"
)

//go:embed ui/index.html
var embeddedWizardHTML string

//go:embed ui/styles.css
var embeddedWizardCSS string

func renderWizardHTML() string {
	return strings.Replace(embeddedWizardHTML, "/*__TAILWIND_CSS__*/", embeddedWizardCSS, 1)
}

type setupMeta struct {
	APIBaseURL        string `json:"apiBaseUrl"`
	DefaultInstallDir string `json:"defaultInstallDir"`
	Preview           bool   `json:"preview"`
	IconDataURI       string `json:"iconDataUri"`
}

type preFlightCheckDTO struct {
	Name    string `json:"name"`
	Status  string `json:"status"`
	Message string `json:"message"`
}

type preFlightReportDTO struct {
	Checks              []preFlightCheckDTO `json:"checks"`
	HasBlockingFailures bool                `json:"hasBlockingFailures"`
	FreezeDetected      bool                `json:"freezeDetected"`
	FreezeToolName      string              `json:"freezeToolName"`
	WebView2OK          bool                `json:"webView2Ok"`
	ExistingSvc         bool                `json:"existingSvc"`
}

type installRequest struct {
	InstallDir string `json:"installDir"`
	APIBaseURL string `json:"apiBaseUrl"`
	DoService  bool   `json:"doService"`
	DoUninst   bool   `json:"doUninst"`
	DoWebView2 bool   `json:"doWebView2"`
	DoStartSvc bool   `json:"doStartSvc"`
}

type apiHealthResult struct {
	OK         bool   `json:"ok"`
	StatusCode int    `json:"statusCode"`
	Message    string `json:"message"`
}

type diskSpaceInfo struct {
	RequiredMB uint64 `json:"requiredMb"`
	FreeMB     uint64 `json:"freeMb"`
	Drive      string `json:"drive"`
	OK         bool   `json:"ok"`
}

func getDiskSpaceInfo(dir string) diskSpaceInfo {
	target := strings.TrimSpace(dir)
	if target == "" {
		target = config.DefaultInstallDir
	}
	reqMB := uint64(installer.MinFreeBytes) / (1024 * 1024)
	drive := filepath.VolumeName(target)
	if drive == "" {
		drive = "target drive"
	}
	freeBytes, err := installer.FreeDiskSpaceBytes(target)
	if err != nil {
		return diskSpaceInfo{RequiredMB: reqMB, Drive: drive, OK: false}
	}
	return diskSpaceInfo{
		RequiredMB: reqMB,
		FreeMB:     freeBytes / (1024 * 1024),
		Drive:      drive,
		OK:         true,
	}
}

func checkAPIHealth(apiURL string, client *http.Client) apiHealthResult {
	trimmed := strings.TrimRight(strings.TrimSpace(apiURL), "/")
	parsed, err := url.Parse(trimmed)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return apiHealthResult{OK: false, Message: "Enter a valid http:// or https:// server URL."}
	}
	if client == nil {
		client = &http.Client{Timeout: 8 * time.Second}
	}
	resp, err := client.Get(trimmed + "/api/health")
	if err != nil {
		return apiHealthResult{OK: false, Message: "Could not connect to server."}
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return apiHealthResult{
			OK:         false,
			StatusCode: resp.StatusCode,
			Message:    fmt.Sprintf("Server returned HTTP %d (expected 200).", resp.StatusCode),
		}
	}
	var payload struct {
		OK      bool   `json:"ok"`
		Service string `json:"service"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil || !payload.OK || payload.Service != "pisolite" {
		return apiHealthResult{
			OK:         false,
			StatusCode: resp.StatusCode,
			Message:    "Server responded, but is not a PisoLite server.",
		}
	}
	return apiHealthResult{
		OK:         true,
		StatusCode: resp.StatusCode,
		Message:    "PisoLite server verified (200 OK).",
	}
}

func buildSetupMeta(apiURL, defaultDir string, preview bool, iconBytes []byte) setupMeta {
	uri := ""
	if len(iconBytes) > 0 {
		uri = "data:image/x-icon;base64," + base64.StdEncoding.EncodeToString(iconBytes)
	}
	return setupMeta{
		APIBaseURL:        apiURL,
		DefaultInstallDir: defaultDir,
		Preview:           preview,
		IconDataURI:       uri,
	}
}

func toPreFlightReportDTO(rep installer.PreFlightReport) preFlightReportDTO {
	checks := make([]preFlightCheckDTO, 0, len(rep.Checks))
	for _, c := range rep.Checks {
		checks = append(checks, preFlightCheckDTO{
			Name:    c.Name,
			Status:  string(c.Status),
			Message: c.Message,
		})
	}
	return preFlightReportDTO{
		Checks:              checks,
		HasBlockingFailures: rep.HasBlockingFailures(),
		FreezeDetected:      rep.FreezeDetected,
		FreezeToolName:      rep.FreezeToolName,
		WebView2OK:          rep.WebView2OK,
		ExistingSvc:         rep.ExistingSvc,
	}
}

func buildPreviewPreFlightReport(apiURL string) preFlightReportDTO {
	return preFlightReportDTO{
		Checks: []preFlightCheckDTO{
			{Name: "OS & Architecture", Status: string(installer.CheckPass), Message: "Windows 64-bit (amd64)"},
			{Name: "Administrator Privileges", Status: string(installer.CheckPass), Message: "Running elevated as Administrator (preview)"},
			{Name: "Installer Payload", Status: string(installer.CheckPass), Message: "Embedded pisolite-agent.exe and pisolite-ui.exe verified (preview)"},
			{Name: "Disk Space", Status: string(installer.CheckPass), Message: "42,150 MB free on target drive"},
			{Name: "Edge WebView2 Runtime", Status: string(installer.CheckPass), Message: "Installed"},
			{Name: "Disk Freeze Software", Status: string(installer.CheckWarn), Message: "Deep Freeze detected — ensure this PC is THAWED before installing"},
			{Name: "Existing Service", Status: string(installer.CheckPass), Message: "Clean install (no existing PisoLite service)"},
			{Name: "Cloud API Connectivity", Status: string(installer.CheckPass), Message: fmt.Sprintf("Reachable (%s)", apiURL)},
		},
		HasBlockingFailures: false,
		FreezeDetected:      true,
		FreezeToolName:      "Deep Freeze",
		WebView2OK:          true,
		ExistingSvc:         false,
	}
}

func normalizeInstallRequest(req installRequest) installRequest {
	req.InstallDir = strings.TrimSpace(req.InstallDir)
	if req.InstallDir == "" {
		req.InstallDir = config.DefaultInstallDir
	}
	req.APIBaseURL = strings.TrimRight(strings.TrimSpace(req.APIBaseURL), "/")
	if req.APIBaseURL == "" {
		req.APIBaseURL = defaultAPIBaseURL
	}
	return req
}

func browseFolderDialog(owner uintptr) string {
	display := make([]uint16, 260)
	bi := browseInfoW{
		hwndOwner:      owner,
		pszDisplayName: &display[0],
		lpszTitle:      utf16Ptr("Select PisoLite Installation Folder"),
		ulFlags:        0x00000041,
	}
	pidl, _, _ := procSHBrowseForFolderW.Call(uintptr(unsafe.Pointer(&bi)))
	if pidl == 0 {
		return ""
	}
	defer procCoTaskMemFree.Call(pidl)
	pathBuf := make([]uint16, 260)
	ok, _, _ := procSHGetPathFromIDListW.Call(pidl, uintptr(unsafe.Pointer(&pathBuf[0])))
	if ok == 0 {
		return ""
	}
	return syscall.UTF16ToString(pathBuf)
}

func runWebViewWizard(preview bool) int {
	if !preview && !installer.IsWebView2Installed() {
		return runWizardGUI()
	}

	dataPath := filepath.Join(os.TempDir(), "pisolite-setup-webview2")
	w := webview2.NewWithOptions(webview2.WebViewOptions{
		Debug:     preview,
		AutoFocus: true,
		DataPath:  dataPath,
		WindowOptions: webview2.WindowOptions{
			Title:  fmt.Sprintf("PisoLite PC Agent Setup (%s)", appVersion),
			Width:  780,
			Height: 580,
			Center: true,
		},
	})
	if w == nil {
		return runWizardGUI()
	}
	defer w.Destroy()

	hwnd := uintptr(w.Window())
	bigIcon, smallIcon := loadEmbeddedIcons()
	if bigIcon != 0 {
		procSendMessageW.Call(hwnd, wmSetIcon, 1, bigIcon)
	}
	if smallIcon != 0 {
		procSendMessageW.Call(hwnd, wmSetIcon, 0, smallIcon)
	}
	w.SetSize(780, 580, webview2.HintFixed)

	var (
		mu         sync.Mutex
		lastReport installer.PreFlightReport
		installing bool
		installOK  bool
	)

	pushProgress := func(pct int, msg string) {
		msgJSON, _ := json.Marshal(msg)
		w.Dispatch(func() {
			w.Eval(fmt.Sprintf("window.__onInstallProgress(%d, %s);", pct, string(msgJSON)))
		})
	}
	pushDone := func(ok bool) {
		mu.Lock()
		installing = false
		installOK = ok
		mu.Unlock()
		w.Dispatch(func() {
			w.Eval(fmt.Sprintf("window.__onInstallDone(%t);", ok))
		})
	}

	_ = w.Bind("setupGetMeta", func() setupMeta {
		return buildSetupMeta(defaultAPIBaseURL, config.DefaultInstallDir, preview, embeddedIconICO)
	})

	_ = w.Bind("setupRunPreFlight", func(apiURL, installDir string) preFlightReportDTO {
		targetAPI := strings.TrimRight(strings.TrimSpace(apiURL), "/")
		if targetAPI == "" {
			targetAPI = defaultAPIBaseURL
		}
		targetDir := strings.TrimSpace(installDir)
		if targetDir == "" {
			targetDir = config.DefaultInstallDir
		}
		if preview {
			time.Sleep(250 * time.Millisecond)
			return buildPreviewPreFlightReport(targetAPI)
		}
		opts := buildPreFlightOpts(false)
		opts.APIBaseURL = targetAPI
		opts.InstallDir = targetDir
		rep := installer.RunPreFlight(opts)
		mu.Lock()
		lastReport = rep
		mu.Unlock()
		return toPreFlightReportDTO(rep)
	})

	_ = w.Bind("setupBrowseFolder", func() string {
		return browseFolderDialog(hwnd)
	})

	_ = w.Bind("setupCheckAPIHealth", func(apiURL string) apiHealthResult {
		return checkAPIHealth(apiURL, nil)
	})

	_ = w.Bind("setupGetDiskSpace", func(dir string) diskSpaceInfo {
		return getDiskSpaceInfo(dir)
	})

	_ = w.Bind("setupStartInstall", func(raw installRequest) error {
		req := normalizeInstallRequest(raw)

		mu.Lock()
		if installing {
			mu.Unlock()
			return nil
		}
		installing = true
		rep := lastReport
		mu.Unlock()

		go func() {
			if preview {
				steps := []struct {
					pct int
					msg string
				}{
					{15, "[1/5] Stopping any running PisoLite service or processes..."},
					{35, "[2/5] Edge WebView2 Runtime already installed (or skipped)."},
					{60, fmt.Sprintf("[3/5] Extracting binaries to %s & saving API URL (%s)...", req.InstallDir, req.APIBaseURL)},
					{80, "[4/5] Registering PisoLite Windows Service & Apps/Features entry..."},
					{95, "[5/5] Starting PisoLite Windows Service..."},
					{100, "PisoLite installation completed successfully! (preview mode — no system changes made)"},
				}
				for _, s := range steps {
					time.Sleep(400 * time.Millisecond)
					pushProgress(s.pct, s.msg)
				}
				pushDone(true)
				return
			}

			fail := func(msg string) {
				pushProgress(0, msg)
				pushDone(false)
			}
			failRollback := func(err error) {
				installer.RollbackCleanInstall(rep.ExistingSvc, req.InstallDir)
				fail("ERROR (rolled back): " + err.Error())
			}

			pushProgress(10, "[1/5] Stopping any running PisoLite service or processes...")
			installer.StopExistingProcesses()

			if freeBytes, err := installer.FreeDiskSpaceBytes(req.InstallDir); err == nil && freeBytes < 200*1024*1024 {
				fail(fmt.Sprintf("ERROR: Insufficient disk space on %s (%d MB free, need at least 200 MB).", req.InstallDir, freeBytes/(1024*1024)))
				return
			}

			if req.DoWebView2 && !rep.WebView2OK {
				pushProgress(25, "[2/5] Installing Microsoft Edge WebView2 Runtime...")
				if err := installer.InstallWebView2(embeddedWebView2); err != nil {
					fail("ERROR: " + err.Error())
					return
				}
			} else {
				pushProgress(25, "[2/5] Edge WebView2 Runtime already installed (or skipped).")
			}

			pushProgress(50, fmt.Sprintf("[3/5] Extracting binaries to %s...", req.InstallDir))
			if err := installer.ExtractBinaries(req.InstallDir, embeddedAgent, embeddedUI); err != nil {
				fail("ERROR: " + err.Error())
				return
			}
			if err := config.SaveAgentConfig(config.DefaultDataDir, req.APIBaseURL); err != nil {
				fail("ERROR: Failed to save Cloud API URL: " + err.Error())
				return
			}

			if req.DoService {
				pushProgress(75, "[4/5] Registering PisoLite Windows Service...")
				if err := installer.RegisterService(req.InstallDir); err != nil {
					failRollback(err)
					return
				}
			} else {
				pushProgress(75, "[4/5] Skipping Windows Service registration (unchecked).")
			}
			if req.DoUninst {
				if err := installer.RegisterUninstallEntry(req.InstallDir); err != nil {
					failRollback(err)
					return
				}
			}

			if req.DoService && req.DoStartSvc {
				pushProgress(90, "[5/5] Starting PisoLite Windows Service...")
				if err := installer.StartService(); err != nil {
					failRollback(err)
					return
				}
			} else {
				pushProgress(90, "[5/5] Skipping service start (unchecked).")
			}

			pushProgress(100, "PisoLite installation completed successfully!")
			pushDone(true)
		}()

		return nil
	})

	_ = w.Bind("setupClose", func() {
		w.Terminate()
	})

	w.SetHtml(renderWizardHTML())
	w.Run()

	mu.Lock()
	ok := installOK
	mu.Unlock()
	if ok {
		return 0
	}
	return 1
}
