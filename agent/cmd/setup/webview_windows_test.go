package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/pisolite/agent/internal/config"
	"github.com/pisolite/agent/internal/installer"
)

func TestBuildSetupMeta(t *testing.T) {
	meta := buildSetupMeta("https://shop.pisolite.app", `C:\Program Files\PisoLite`, true, []byte{0x00, 0x00, 0x01, 0x00})
	if meta.APIBaseURL != "https://shop.pisolite.app" {
		t.Fatalf("expected apiBaseUrl, got %q", meta.APIBaseURL)
	}
	if meta.DefaultInstallDir != `C:\Program Files\PisoLite` {
		t.Fatalf("expected defaultInstallDir, got %q", meta.DefaultInstallDir)
	}
	if !meta.Preview {
		t.Fatalf("expected preview=true")
	}
	if !strings.HasPrefix(meta.IconDataURI, "data:image/x-icon;base64,") {
		t.Fatalf("expected icon data URI, got %q", meta.IconDataURI)
	}

	emptyMeta := buildSetupMeta("http://localhost:3000", "", false, nil)
	if emptyMeta.IconDataURI != "" {
		t.Fatalf("expected empty iconDataUri when iconBytes is nil, got %q", emptyMeta.IconDataURI)
	}
}

func TestToPreFlightReportDTO(t *testing.T) {
	rep := installer.PreFlightReport{
		Checks: []installer.CheckResult{
			{Name: "OS", Status: installer.CheckPass, Message: "Windows"},
			{Name: "Payload", Status: installer.CheckFail, Message: "Missing"},
		},
		FreezeDetected: true,
		FreezeToolName: "Deep Freeze",
		WebView2OK:     true,
		ExistingSvc:    true,
	}

	dto := toPreFlightReportDTO(rep)
	if len(dto.Checks) != 2 {
		t.Fatalf("expected 2 checks, got %d", len(dto.Checks))
	}
	if !dto.HasBlockingFailures {
		t.Fatalf("expected HasBlockingFailures=true")
	}
	if !dto.FreezeDetected || dto.FreezeToolName != "Deep Freeze" {
		t.Fatalf("expected FreezeDetected=true with Deep Freeze, got %v %q", dto.FreezeDetected, dto.FreezeToolName)
	}
	if !dto.WebView2OK || !dto.ExistingSvc {
		t.Fatalf("expected WebView2OK and ExistingSvc true")
	}
}

func TestBuildPreviewPreFlightReport(t *testing.T) {
	dto := buildPreviewPreFlightReport("https://demo.pisolite.app")
	if dto.HasBlockingFailures {
		t.Fatalf("preview report should not have blocking failures")
	}
	if len(dto.Checks) < 6 {
		t.Fatalf("expected realistic preview checks, got %d", len(dto.Checks))
	}
	if !dto.FreezeDetected {
		t.Fatalf("expected preview report to demonstrate freeze warning banner")
	}
	foundAPI := false
	for _, c := range dto.Checks {
		if strings.Contains(c.Message, "https://demo.pisolite.app") {
			foundAPI = true
			break
		}
	}
	if !foundAPI {
		t.Fatalf("expected preview report to include API URL")
	}
}

func TestNormalizeInstallRequest(t *testing.T) {
	req := normalizeInstallRequest(installRequest{
		InstallDir: "   ",
		DoService:  true,
		DoUninst:   false,
		DoWebView2: true,
		DoStartSvc: false,
	})
	if req.InstallDir != config.DefaultInstallDir {
		t.Fatalf("expected default install dir %q, got %q", config.DefaultInstallDir, req.InstallDir)
	}
	if !req.DoService || req.DoUninst || !req.DoWebView2 || req.DoStartSvc {
		t.Fatalf("boolean flags should be preserved")
	}

	custom := normalizeInstallRequest(installRequest{
		InstallDir: `  D:\PisoLite  `,
		APIBaseURL: "  https://selfhosted.example.com/  ",
	})
	if custom.InstallDir != `D:\PisoLite` {
		t.Fatalf("expected trimmed custom dir, got %q", custom.InstallDir)
	}
	if custom.APIBaseURL != "https://selfhosted.example.com" {
		t.Fatalf("expected trimmed custom APIBaseURL, got %q", custom.APIBaseURL)
	}
}

func TestEmbeddedWizardHTML(t *testing.T) {
	html := renderWizardHTML()
	if !strings.Contains(html, "PisoLite PC Agent Setup") {
		t.Fatalf("renderWizardHTML missing title")
	}
	if strings.Contains(html, "/*__TAILWIND_CSS__*/") {
		t.Fatalf("renderWizardHTML did not inject Tailwind CSS")
	}
	if !strings.Contains(html, "#7c3aed") && !strings.Contains(html, "#7C3AED") {
		t.Fatalf("renderWizardHTML missing DESIGN_CONTEXT primary token")
	}
	if !strings.Contains(html, "setupRunPreFlight") || !strings.Contains(html, "setupStartInstall") || !strings.Contains(html, "setupCheckAPIHealth") {
		t.Fatalf("renderWizardHTML missing Go bridge bindings")
	}
}

func TestCheckAPIHealth(t *testing.T) {
	okSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/health" {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"ok":true,"service":"pisolite"}`))
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer okSrv.Close()

	res := checkAPIHealth(okSrv.URL+"/", okSrv.Client())
	if !res.OK || res.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 OK PisoLite health check, got %+v", res)
	}

	nonPisoSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"ok":true,"service":"other"}`))
	}))
	defer nonPisoSrv.Close()

	nonPisoRes := checkAPIHealth(nonPisoSrv.URL, nonPisoSrv.Client())
	if nonPisoRes.OK {
		t.Fatalf("expected non-PisoLite server to fail health check, got %+v", nonPisoRes)
	}

	failSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer failSrv.Close()

	failRes := checkAPIHealth(failSrv.URL, failSrv.Client())
	if failRes.OK || failRes.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("expected non-200 health check to fail, got %+v", failRes)
	}

	invalidRes := checkAPIHealth("not-a-url", nil)
	if invalidRes.OK {
		t.Fatalf("expected invalid URL to fail health check")
	}
}

func TestGetDiskSpaceInfo(t *testing.T) {
	info := getDiskSpaceInfo(t.TempDir())
	if !info.OK {
		t.Fatalf("expected OK disk space info for temp dir, got %+v", info)
	}
	if info.RequiredMB == 0 {
		t.Fatalf("expected non-zero RequiredMB")
	}
	if info.FreeMB == 0 {
		t.Fatalf("expected non-zero FreeMB")
	}
}
