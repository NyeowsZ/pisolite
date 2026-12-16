package installer

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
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

