package installer

import (
	"net/http"
	"net/http/httptest"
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

func TestRunPreFlightBlockingAndDryRun(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	// Missing embedded binaries must fail pre-flight
	repFail := RunPreFlight(PreFlightOptions{
		InstallDir:      t.TempDir(),
		DataDir:         t.TempDir(),
		APIBaseURL:      srv.URL,
		HasEmbeddedBins: false,
		HasWebView2Exe:  true,
		RequireAdmin:    false,
	})
	if !repFail.HasBlockingFailures() {
		t.Fatalf("expected blocking failure when HasEmbeddedBins=false, got %+v", repFail.Checks)
	}

	// Dry-run with embedded binaries and reachable API must pass
	repPass := RunPreFlight(PreFlightOptions{
		InstallDir:      t.TempDir(),
		DataDir:         t.TempDir(),
		APIBaseURL:      srv.URL,
		HasEmbeddedBins: true,
		HasWebView2Exe:  true,
		RequireAdmin:    false,
	})
	if repPass.HasBlockingFailures() {
		t.Fatalf("expected dry-run pre-flight to pass, got %+v", repPass.Checks)
	}
}

func TestRollbackCleanInstallRemovesExtractedBinaries(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "PisoLite")
	if err := ExtractBinaries(dir, []byte("agent-bin"), []byte("ui-bin")); err != nil {
		t.Fatalf("ExtractBinaries failed: %v", err)
	}
	RollbackCleanInstall(false, dir)
	if _, err := os.Stat(filepath.Join(dir, "pisolite-agent.exe")); !os.IsNotExist(err) {
		t.Fatalf("expected pisolite-agent.exe removed on rollback, got err=%v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "pisolite-ui.exe")); !os.IsNotExist(err) {
		t.Fatalf("expected pisolite-ui.exe removed on rollback, got err=%v", err)
	}
}

func TestUninstallSafeModeRejectsNormalBoot(t *testing.T) {
	if IsSafeMode() {
		t.Skip("running in Windows Safe Mode")
	}
	err := UninstallSafeMode(t.TempDir(), t.TempDir(), nil)
	if err == nil {
		t.Fatal("expected UninstallSafeMode to fail when not booted in Safe Mode")
	}
}
