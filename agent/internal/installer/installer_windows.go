package installer

import (
	"bytes"
	"encoding/csv"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

const (
	ServiceName      = "PisoLite"
	UninstallRegPath = `SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\PisoLite`
	WebView2ClientID = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
	AdminNamedPipe   = `\\.\pipe\PisoLiteAdminControl`
	MinFreeBytes     = 100 * 1024 * 1024 // 100 MB
)

// FreezeToolMarkers lists known disk-freeze executables / service names.
var FreezeToolMarkers = []struct {
	Name   string
	Marker string
}{
	{Name: "Deep Freeze", Marker: "dfserv.exe"},
	{Name: "Deep Freeze", Marker: "frzstate2k"},
	{Name: "Shadow Defender", Marker: "shadowdefender"},
}

// CheckStatus represents the outcome of a single pre-flight check.
type CheckStatus string

const (
	CheckPass CheckStatus = "PASS"
	CheckWarn CheckStatus = "WARN"
	CheckFail CheckStatus = "FAIL"
)

// CheckResult is a single pre-flight check item.
type CheckResult struct {
	Name    string
	Status  CheckStatus
	Message string
}

// PreFlightOptions configures pre-flight validation.
type PreFlightOptions struct {
	InstallDir      string
	DataDir         string
	APIBaseURL      string
	HasEmbeddedBins bool
	HasWebView2Exe  bool
	RequireAdmin    bool
}

// PreFlightReport summarizes all pre-flight checks before installation.
type PreFlightReport struct {
	Checks         []CheckResult
	FreezeDetected bool
	FreezeToolName string
	WebView2OK     bool
	ExistingSvc    bool
}

// HasBlockingFailures returns true if any check has CheckFail status.
func (r PreFlightReport) HasBlockingFailures() bool {
	for _, c := range r.Checks {
		if c.Status == CheckFail {
			return true
		}
	}
	return false
}

// DetectFreezeToolFromList checks a list of running process names for disk-freeze software.
func DetectFreezeToolFromList(processNames []string) (bool, string) {
	for _, p := range processNames {
		lower := strings.ToLower(strings.TrimSpace(p))
		for _, m := range FreezeToolMarkers {
			if strings.Contains(lower, m.Marker) {
				return true, m.Name
			}
		}
	}
	return false, ""
}

// IsAdmin returns true if the current process is running with elevated Administrator privileges.
func IsAdmin() bool {
	token := windows.GetCurrentProcessToken()
	return token.IsElevated()
}

// ListRunningProcesses returns lowercase executable names from tasklist.
func ListRunningProcesses() ([]string, error) {
	out, err := exec.Command("tasklist", "/FO", "CSV", "/NH").Output()
	if err != nil {
		return nil, err
	}
	r := csv.NewReader(bytes.NewReader(out))
	records, err := r.ReadAll()
	if err != nil {
		return nil, err
	}
	names := make([]string, 0, len(records))
	for _, rec := range records {
		if len(rec) > 0 && strings.TrimSpace(rec[0]) != "" {
			names = append(names, strings.TrimSpace(rec[0]))
		}
	}
	return names, nil
}

// FreeDiskSpaceBytes returns available free bytes on the volume containing dir.
func FreeDiskSpaceBytes(dir string) (uint64, error) {
	vol := filepath.VolumeName(dir)
	if vol == "" {
		vol = "C:"
	}
	root := vol + `\`
	rootPtr, err := windows.UTF16PtrFromString(root)
	if err != nil {
		return 0, err
	}
	var freeBytesAvailable, totalBytes, totalFreeBytes uint64
	if err := windows.GetDiskFreeSpaceEx(rootPtr, &freeBytesAvailable, &totalBytes, &totalFreeBytes); err != nil {
		return 0, err
	}
	return freeBytesAvailable, nil
}

// IsWebView2Installed checks the standard 64-bit and WOW6432Node Edge WebView2 registry keys.
func IsWebView2Installed() bool {
	paths := []string{
		`SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\` + WebView2ClientID,
		`SOFTWARE\Microsoft\EdgeUpdate\Clients\` + WebView2ClientID,
	}
	for _, p := range paths {
		k, err := registry.OpenKey(registry.LOCAL_MACHINE, p, registry.QUERY_VALUE)
		if err == nil {
			pv, _, err := k.GetStringValue("pv")
			k.Close()
			if err == nil && pv != "" && pv != "0.0.0.0" {
				return true
			}
		}
	}
	return false
}

// IsServiceInstalled checks whether the PisoLite Windows service already exists.
func IsServiceInstalled() bool {
	cmd := exec.Command("sc.exe", "query", ServiceName)
	return cmd.Run() == nil
}

// CheckAPIReachable performs a quick HTTP check against apiBaseURL.
func CheckAPIReachable(apiBaseURL string) error {
	if strings.TrimSpace(apiBaseURL) == "" {
		return errors.New("empty API URL")
	}
	client := &http.Client{Timeout: 5 * time.Second}
	resp, err := client.Get(strings.TrimRight(apiBaseURL, "/") + "/api/health")
	if err != nil {
		return err
	}
	_ = resp.Body.Close()
	// Any HTTP response (even 404) proves TCP/TLS connectivity to the server.
	return nil
}

// RunPreFlight executes all pre-flight checks without mutating the system.
func RunPreFlight(opts PreFlightOptions) PreFlightReport {
	var rep PreFlightReport

	// 1. OS & Architecture
	if runtime.GOOS == "windows" && runtime.GOARCH == "amd64" {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:    "OS & Architecture",
			Status:  CheckPass,
			Message: "Windows 64-bit (amd64)",
		})
	} else {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:    "OS & Architecture",
			Status:  CheckFail,
			Message: fmt.Sprintf("Unsupported platform %s/%s (requires windows/amd64)", runtime.GOOS, runtime.GOARCH),
		})
	}

	// 2. Administrator privileges
	if IsAdmin() {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:    "Administrator Privileges",
			Status:  CheckPass,
			Message: "Running elevated as Administrator",
		})
	} else if opts.RequireAdmin {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:    "Administrator Privileges",
			Status:  CheckFail,
			Message: "Must run as Administrator (right-click -> Run as administrator)",
		})
	} else {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:    "Administrator Privileges",
			Status:  CheckWarn,
			Message: "Not running as Administrator (dry-run mode)",
		})
	}

	// 3. Embedded payloads
	if opts.HasEmbeddedBins {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:    "Installer Payload",
			Status:  CheckPass,
			Message: "Embedded pisolite-agent.exe and pisolite-ui.exe verified",
		})
	} else {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:    "Installer Payload",
			Status:  CheckFail,
			Message: "Dev stub build (missing -tags release_embed binaries)",
		})
	}

	// 4. Disk space
	freeBytes, err := FreeDiskSpaceBytes(opts.InstallDir)
	if err != nil {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:    "Disk Space",
			Status:  CheckWarn,
			Message: fmt.Sprintf("Could not check free space: %v", err),
		})
	} else if freeBytes < MinFreeBytes {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:    "Disk Space",
			Status:  CheckFail,
			Message: fmt.Sprintf("Insufficient disk space: %d MB free (need >= 100 MB)", freeBytes/(1024*1024)),
		})
	} else {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:    "Disk Space",
			Status:  CheckPass,
			Message: fmt.Sprintf("%d MB free on target drive", freeBytes/(1024*1024)),
		})
	}

	// 5. WebView2 Runtime
	rep.WebView2OK = IsWebView2Installed()
	if rep.WebView2OK {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:    "Edge WebView2 Runtime",
			Status:  CheckPass,
			Message: "Installed",
		})
	} else if opts.HasWebView2Exe {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:    "Edge WebView2 Runtime",
			Status:  CheckWarn,
			Message: "Not detected — will run embedded MicrosoftEdgeWebview2Setup.exe during install",
		})
	} else {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:    "Edge WebView2 Runtime",
			Status:  CheckFail,
			Message: "Not installed and no embedded bootstrapper available",
		})
	}

	// 6. Deep Freeze / Shadow Defender
	procs, err := ListRunningProcesses()
	if err != nil {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:    "Disk Freeze Software",
			Status:  CheckWarn,
			Message: fmt.Sprintf("Could not scan running processes: %v", err),
		})
	} else if detected, tool := DetectFreezeToolFromList(procs); detected {
		rep.FreezeDetected = true
		rep.FreezeToolName = tool
		rep.Checks = append(rep.Checks, CheckResult{
			Name:    "Disk Freeze Software",
			Status:  CheckWarn,
			Message: fmt.Sprintf("%s detected — ensure this PC is THAWED before installing or changes will vanish on reboot", tool),
		})
	} else {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:    "Disk Freeze Software",
			Status:  CheckPass,
			Message: "No Deep Freeze / Shadow Defender detected",
		})
	}

	// 7. Existing PisoLite service
	rep.ExistingSvc = IsServiceInstalled()
	if rep.ExistingSvc {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:    "Existing Service",
			Status:  CheckWarn,
			Message: "Existing PisoLite service detected — will stop and upgrade in place",
		})
	} else {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:    "Existing Service",
			Status:  CheckPass,
			Message: "Clean install (no existing PisoLite service)",
		})
	}

	// 8. Cloud API reachability (non-blocking warning)
	if err := CheckAPIReachable(opts.APIBaseURL); err != nil {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:    "Cloud API Connectivity",
			Status:  CheckWarn,
			Message: fmt.Sprintf("Cannot reach %s right now (%v) — agent will retry on boot", opts.APIBaseURL, err),
		})
	} else {
		rep.Checks = append(rep.Checks, CheckResult{
			Name:    "Cloud API Connectivity",
			Status:  CheckPass,
			Message: fmt.Sprintf("Reachable (%s)", opts.APIBaseURL),
		})
	}

	return rep
}

// ExtractBinaries writes pisolite-agent.exe and pisolite-ui.exe atomically into installDir.
func ExtractBinaries(installDir string, agentBytes, uiBytes []byte) error {
	if err := os.MkdirAll(installDir, 0o755); err != nil {
		return err
	}
	writeAtomic := func(name string, data []byte) error {
		if len(data) == 0 {
			return nil
		}
		finalPath := filepath.Join(installDir, name)
		tmpPath := finalPath + ".tmp"
		if err := os.WriteFile(tmpPath, data, 0o755); err != nil {
			return err
		}
		if err := os.Rename(tmpPath, finalPath); err != nil {
			_ = os.Remove(tmpPath)
			return err
		}
		return nil
	}
	if err := writeAtomic("pisolite-agent.exe", agentBytes); err != nil {
		return fmt.Errorf("extract pisolite-agent.exe: %w", err)
	}
	if err := writeAtomic("pisolite-ui.exe", uiBytes); err != nil {
		return fmt.Errorf("extract pisolite-ui.exe: %w", err)
	}
	return nil
}

// InstallWebView2 runs the embedded MicrosoftEdgeWebview2Setup.exe silently.
func InstallWebView2(bootstrapper []byte) error {
	if len(bootstrapper) == 0 {
		return errors.New("embedded WebView2 bootstrapper is empty")
	}
	tmpFile := filepath.Join(os.TempDir(), "PisoLite-WebView2Setup.exe")
	if err := os.WriteFile(tmpFile, bootstrapper, 0o755); err != nil {
		return err
	}
	defer os.Remove(tmpFile)

	cmd := exec.Command(tmpFile, "/silent", "/install")
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("WebView2 install failed: %w (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}

// WaitForServiceStopped polls sc.exe query until the PisoLite service is STOPPED
// (or does not exist) or until timeout elapses. This prevents Error 1072 (marked for delete).
func WaitForServiceStopped(timeout time.Duration) bool {
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		out, err := exec.Command("sc.exe", "query", ServiceName).CombinedOutput()
		if err != nil {
			// Service does not exist or cannot be queried (already deleted)
			return true
		}
		if strings.Contains(string(out), "STOPPED") {
			return true
		}
		time.Sleep(250 * time.Millisecond)
	}
	return false
}

// StopServiceAndWait stops the PisoLite service, waits for it to reach STOPPED,
// and terminates any lingering pisolite-ui.exe process.
func StopServiceAndWait(timeout time.Duration) {
	_ = exec.Command("sc.exe", "stop", ServiceName).Run()
	WaitForServiceStopped(timeout)
	_ = exec.Command("taskkill", "/F", "/IM", "pisolite-ui.exe").Run()
}

// StopExistingProcesses stops the PisoLite service and any lingering agent/UI executables.
// Only call this from PisoLite-Setup.exe (not from inside pisolite-agent.exe itself).
func StopExistingProcesses() {
	StopServiceAndWait(5 * time.Second)
	_ = exec.Command("taskkill", "/F", "/IM", "pisolite-agent.exe").Run()
	time.Sleep(500 * time.Millisecond)
}

// IsSafeMode returns true if Windows is currently booted in Safe Mode (SM_CLEANBOOT > 0).
func IsSafeMode() bool {
	user32 := windows.NewLazySystemDLL("user32.dll")
	getSysMetrics := user32.NewProc("GetSystemMetrics")
	const smCleanBoot = 67
	r, _, _ := getSysMetrics.Call(smCleanBoot)
	return r > 0
}

// RelaunchElevated triggers a Windows UAC prompt to relaunch the current executable as Administrator.
func RelaunchElevated(args string) error {
	exePath, err := os.Executable()
	if err != nil {
		return err
	}
	shell32 := windows.NewLazySystemDLL("shell32.dll")
	shellExecuteW := shell32.NewProc("ShellExecuteW")
	verb, _ := windows.UTF16PtrFromString("runas")
	file, _ := windows.UTF16PtrFromString(exePath)
	params, _ := windows.UTF16PtrFromString(args)
	const swShowNormal = 1
	r, _, callErr := shellExecuteW.Call(
		0,
		uintptr(unsafe.Pointer(verb)),
		uintptr(unsafe.Pointer(file)),
		uintptr(unsafe.Pointer(params)),
		0,
		swShowNormal,
	)
	if r <= 32 {
		return fmt.Errorf("UAC elevation declined or failed (code %d): %w", r, callErr)
	}
	return nil
}

// RegisterService creates or updates the PisoLite LocalSystem service with auto-restart recovery.
func RegisterService(installDir string) error {
	binPath := filepath.Join(installDir, "pisolite-agent.exe")
	if IsServiceInstalled() {
		cmd := exec.Command("sc.exe", "config", ServiceName, "binPath=", fmt.Sprintf(`"%s"`, binPath), "start=", "auto")
		if out, err := cmd.CombinedOutput(); err != nil {
			return fmt.Errorf("sc config failed: %w (%s)", err, strings.TrimSpace(string(out)))
		}
	} else {
		cmd := exec.Command("sc.exe", "create", ServiceName, "binPath=", fmt.Sprintf(`"%s"`, binPath), "start=", "auto", "DisplayName=", "PisoLite PC Agent")
		if out, err := cmd.CombinedOutput(); err != nil {
			return fmt.Errorf("sc create failed: %w (%s)", err, strings.TrimSpace(string(out)))
		}
	}
	// Configure auto-restart on failure (5s / 10s / 30s)
	_ = exec.Command("sc.exe", "failure", ServiceName, "reset=", "86400", "actions=", "restart/5000/restart/10000/restart/30000").Run()
	return nil
}

// StartService starts the PisoLite Windows service.
func StartService() error {
	cmd := exec.Command("sc.exe", "start", ServiceName)
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("sc start failed: %w (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}

// RegisterUninstallEntry writes the Apps & Features uninstall registry keys.
func RegisterUninstallEntry(installDir string) error {
	k, _, err := registry.CreateKey(registry.LOCAL_MACHINE, UninstallRegPath, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer k.Close()

	_ = k.SetStringValue("DisplayName", "PisoLite PC Agent")
	_ = k.SetStringValue("Publisher", "PisoLite")
	_ = k.SetStringValue("InstallLocation", installDir)
	_ = k.SetStringValue("UninstallString", UninstallStringForDir(installDir))
	_ = k.SetDWordValue("NoModify", 1)
	_ = k.SetDWordValue("NoRepair", 1)
	return nil
}

// RollbackCleanInstall removes the newly registered service, uninstall key, and extracted binaries on failure.
func RollbackCleanInstall(wasExisting bool, installDir string) {
	if !wasExisting {
		StopServiceAndWait(5 * time.Second)
		_ = exec.Command("sc.exe", "delete", ServiceName).Run()
		_ = registry.DeleteKey(registry.LOCAL_MACHINE, UninstallRegPath)
		if installDir != "" {
			_ = os.Remove(filepath.Join(installDir, "pisolite-agent.exe"))
			_ = os.Remove(filepath.Join(installDir, "pisolite-ui.exe"))
			_ = os.Remove(installDir)
		}
	}
}

// UninstallStringForDir returns the escaped UninstallString value required by Apps & Features.
func UninstallStringForDir(installDir string) string {
	return `"` + filepath.Join(installDir, "pisolite-agent.exe") + `" --uninstall`
}

// scheduleDirRemoval spawns a detached cmd.exe that waits briefly for the current
// process to exit and then deletes installDir.
func scheduleDirRemoval(installDir string) {
	if installDir == "" {
		return
	}
	cmdStr := fmt.Sprintf(`ping 127.0.0.1 -n 3 > nul & rmdir /s /q "%s"`, installDir)
	_ = exec.Command("cmd.exe", "/C", cmdStr).Start()
}

// performUninstallCleanup restores policies, stops and deletes the service,
// removes the Apps & Features registry entry, and wipes dataDir.
func performUninstallCleanup(dataDir string, restorePolicies func() error) {
	if restorePolicies != nil {
		_ = restorePolicies()
	}
	StopServiceAndWait(10 * time.Second)
	_ = exec.Command("sc.exe", "delete", ServiceName).Run()
	_ = registry.DeleteKey(registry.LOCAL_MACHINE, UninstallRegPath)
	if dataDir != "" {
		_ = os.RemoveAll(dataDir)
	}
}

// UninstallSafeMode performs an emergency uninstall strictly when Windows is booted in Safe Mode.
func UninstallSafeMode(installDir, dataDir string, restorePolicies func() error) error {
	if !IsSafeMode() {
		return errors.New("emergency uninstall requires Windows Safe Mode")
	}
	if !IsAdmin() {
		return errors.New("administrator privileges required")
	}
	performUninstallCleanup(dataDir, restorePolicies)
	scheduleDirRemoval(installDir)
	return nil
}

// UninstallInteractive prompts the user with a native Windows confirmation dialog
// (or owner TOTP / Challenge-Response / Recovery Password verification if paired),
// stops and removes the PisoLite service, deletes the Apps & Features registry key,
// wipes dataDir, and schedules removal of the install directory after the dialog closes.
func UninstallInteractive(installDir, dataDir string, isPaired bool, otpSecret, recoveryHash string, restorePolicies func() error, onPairedUninstall func()) error {
	user32 := windows.NewLazySystemDLL("user32.dll")
	msgBox := user32.NewProc("MessageBoxW")

	const (
		mbYesNo           = 0x00000004
		mbIconQuestion    = 0x00000020
		mbIconInformation = 0x00000040
		mbIconError       = 0x00000010
		idYes             = 6
	)

	title, _ := windows.UTF16PtrFromString("Uninstall PisoLite PC Agent")
	if !IsAdmin() {
		if err := RelaunchElevated("--uninstall"); err == nil {
			return nil
		}
		msg, _ := windows.UTF16PtrFromString("Administrator privileges are required to uninstall PisoLite.")
		msgBox.Call(0, uintptr(unsafe.Pointer(msg)), uintptr(unsafe.Pointer(title)), mbIconError)
		return errors.New("administrator privileges required")
	}

	if isPaired {
		if !PromptOwnerUninstallAuth(otpSecret, recoveryHash) {
			return nil
		}
		if onPairedUninstall != nil {
			onPairedUninstall()
		}
	} else {
		prompt, _ := windows.UTF16PtrFromString(
			fmt.Sprintf("Are you sure you want to uninstall PisoLite PC Agent?\n\nThis will stop and remove the PisoLite Windows Service and delete files in:\n%s", installDir),
		)
		res, _, _ := msgBox.Call(0, uintptr(unsafe.Pointer(prompt)), uintptr(unsafe.Pointer(title)), mbYesNo|mbIconQuestion)
		if res != idYes {
			return nil
		}
	}

	performUninstallCleanup(dataDir, restorePolicies)

	doneMsg, _ := windows.UTF16PtrFromString("PisoLite PC Agent has been uninstalled.")
	msgBox.Call(0, uintptr(unsafe.Pointer(doneMsg)), uintptr(unsafe.Pointer(title)), mbIconInformation)

	// Schedule removal AFTER the user dismisses the dialog so this process exits immediately
	// and Windows can cleanly delete pisolite-agent.exe and installDir.
	scheduleDirRemoval(installDir)
	return nil
}
