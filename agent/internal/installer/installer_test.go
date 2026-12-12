package installer

import (
	"os"
	"path/filepath"
	"testing"
)

func TestDetectFreezeToolFromList(t *testing.T) {
	detected, name := DetectFreezeToolFromList([]string{"explorer.exe", "DFServ.exe", "chrome.exe"})
	if !detected || name != "Deep Freeze" {
		t.Fatalf("expected Deep Freeze detected, got (%v, %q)", detected, name)
	}

	detected, name = DetectFreezeToolFromList([]string{"explorer.exe", "chrome.exe"})
	if detected || name != "" {
		t.Fatalf("expected no freeze tool, got (%v, %q)", detected, name)
	}
}

func TestExtractBinariesAndUninstallString(t *testing.T) {
	dir := t.TempDir()
	if err := ExtractBinaries(dir, []byte("agent-bin"), []byte("ui-bin")); err != nil {
		t.Fatalf("ExtractBinaries failed: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "pisolite-agent.exe")); err != nil {
		t.Fatalf("expected pisolite-agent.exe: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "pisolite-ui.exe")); err != nil {
		t.Fatalf("expected pisolite-ui.exe: %v", err)
	}

	got := UninstallStringForDir(`C:\Program Files\PisoLite`)
	want := `"C:\Program Files\PisoLite\pisolite-agent.exe" --uninstall`
	if got != want {
		t.Fatalf("UninstallStringForDir = %q, want %q", got, want)
	}
}
