package installer

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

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
