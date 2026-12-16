package installer

import (
	"bytes"
	"encoding/csv"
	"errors"
	"fmt"
	"net/http"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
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
