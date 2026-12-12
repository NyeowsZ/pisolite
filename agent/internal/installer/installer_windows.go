package installer

import (
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/sys/windows/registry"
)

const (
	ServiceName       = "PisoLite"
	UninstallRegPath  = `SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\PisoLite`
	WebView2ClientID  = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
	AdminNamedPipe    = `\\.\pipe\PisoLiteAdminControl`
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

// ExtractBinaries writes pisolite-agent.exe and pisolite-ui.exe into installDir.
func ExtractBinaries(installDir string, agentBytes, uiBytes []byte) error {
	if err := os.MkdirAll(installDir, 0o755); err != nil {
		return err
	}
	if len(agentBytes) > 0 {
		if err := os.WriteFile(filepath.Join(installDir, "pisolite-agent.exe"), agentBytes, 0o755); err != nil {
			return err
		}
	}
	if len(uiBytes) > 0 {
		if err := os.WriteFile(filepath.Join(installDir, "pisolite-ui.exe"), uiBytes, 0o755); err != nil {
			return err
		}
	}
	return nil
}

// UninstallStringForDir returns the escaped UninstallString value required by Apps & Features.
func UninstallStringForDir(installDir string) string {
	return `"` + filepath.Join(installDir, "pisolite-agent.exe") + `" --uninstall`
}
