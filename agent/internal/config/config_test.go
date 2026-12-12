package config

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestStoreCredentialsAndCachedConfigDPAPI(t *testing.T) {
	dir := t.TempDir()
	store := NewStore(dir)

	creds := Credentials{
		PCID:             "pc-123",
		DeviceSecret:     "dev-secret-abc",
		OfflineOTPSecret: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
		APIBaseURL:       "https://example.com",
	}
	if err := store.SaveCredentials(creds); err != nil {
		t.Fatalf("SaveCredentials failed: %v", err)
	}
	if !store.HasCredentials() {
		t.Fatal("expected HasCredentials() to be true")
	}

	loaded, err := store.LoadCredentials()
	if err != nil {
		t.Fatalf("LoadCredentials failed: %v", err)
	}
	if loaded != creds {
		t.Fatalf("credentials mismatch: got %+v want %+v", loaded, creds)
	}

	cfg := CachedConfig{
		ShopName:            "PisoLite Demo",
		PCLabel:             "PC-01",
		GraceMinutes:        5,
		LowTimeAlertMinutes: 1,
		LowTimePingEnabled:  true,
		RatePresets:         []RatePreset{{Label: "15m", Minutes: 15, Price: 5}},
	}
	if err := store.SaveCachedConfig(cfg); err != nil {
		t.Fatalf("SaveCachedConfig failed: %v", err)
	}
	loadedCfg, err := store.LoadCachedConfig()
	if err != nil {
		t.Fatalf("LoadCachedConfig failed: %v", err)
	}
	if loadedCfg.ShopName != cfg.ShopName || len(loadedCfg.RatePresets) != 1 {
		t.Fatalf("cached config mismatch: %+v", loadedCfg)
	}

	if err := store.DeleteCredentials(); err != nil {
		t.Fatalf("DeleteCredentials failed: %v", err)
	}
	if store.HasCredentials() {
		t.Fatal("expected credentials deleted")
	}
}

func TestDownloadWallpaperValidation(t *testing.T) {
	store := NewStore(t.TempDir())

	// Reject non-HTTPS
	if _, err := store.DownloadWallpaper("http://example.com/bg.png", nil); err == nil {
		t.Fatal("expected http URL to be rejected")
	}

	// Valid HTTPS PNG via httptest TLS server
	pngBytes := []byte{0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a}
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ok.png":
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write(pngBytes)
		case "/bad.txt":
			w.Header().Set("Content-Type", "text/plain")
			_, _ = w.Write([]byte("not an image"))
		case "/huge.png":
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write(bytes.Repeat([]byte("A"), MaxWallpaperBytes+10))
		}
	}))
	defer srv.Close()

	ct, err := store.DownloadWallpaper(srv.URL+"/ok.png", srv.Client())
	if err != nil || ct != "image/png" {
		t.Fatalf("expected ok.png to succeed, got ct=%q err=%v", ct, err)
	}
	gotBytes, gotCT, err := store.ReadWallpaper()
	if err != nil || gotCT != "image/png" || !bytes.Equal(gotBytes, pngBytes) {
		t.Fatalf("ReadWallpaper mismatch: len=%d ct=%q err=%v", len(gotBytes), gotCT, err)
	}

	if _, err := store.DownloadWallpaper(srv.URL+"/bad.txt", srv.Client()); err == nil {
		t.Fatal("expected text/plain to be rejected")
	}
	if _, err := store.DownloadWallpaper(srv.URL+"/huge.png", srv.Client()); err == nil {
		t.Fatal("expected >5MB wallpaper to be rejected")
	}
}
