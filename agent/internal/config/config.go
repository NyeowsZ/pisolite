package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	DefaultDataDir        = `C:\ProgramData\PisoLite`
	DefaultInstallDir     = `C:\Program Files\PisoLite`
	CredentialsFileName   = "credentials.dat"
	CachedConfigFileName  = "cached_config.dat"
	WallpaperFileName     = "wallpaper.bin"
	WallpaperMetaFileName = "wallpaper.meta"
	MaxWallpaperBytes     = 5 * 1024 * 1024 // 5 MB cap
)

var (
	ErrNotFound         = errors.New("not found")
	ErrInvalidWallpaper = errors.New("invalid wallpaper")
)

// Credentials stored in DPAPI-encrypted credentials.dat.
type Credentials struct {
	PCID             string `json:"pc_id"`
	DeviceSecret     string `json:"device_secret"`
	OfflineOTPSecret string `json:"offline_otp_secret"`
	APIBaseURL       string `json:"api_base_url"`
}

// RatePreset mirrors the shop rate card preset.
type RatePreset struct {
	Label   string `json:"label"`
	Minutes int    `json:"minutes"`
	Price   int    `json:"price"`
}

// CachedConfig stored in DPAPI-encrypted cached_config.dat for offline boots.
type CachedConfig struct {
	ShopName             string       `json:"shop_name"`
	PCLabel              string       `json:"pc_label"`
	RatePresets          []RatePreset `json:"rate_presets"`
	RecoveryPasswordHash string       `json:"recovery_password_hash"`
	GraceMinutes         int          `json:"grace_minutes"`
	LowTimeAlertMinutes  int          `json:"low_time_alert_minutes"`
	LowTimePingEnabled   bool         `json:"low_time_ping_enabled"`
	WallpaperURL         string       `json:"wallpaper_url"`
	WallpaperRev         int          `json:"wallpaper_rev"`
}

// Store manages Deep Freeze-safe DPAPI files under DataDir.
type Store struct {
	DataDir string
	Protect func([]byte) ([]byte, error)
	Unprot  func([]byte) ([]byte, error)
}

// NewStore creates a Store backed by Windows DPAPI.
func NewStore(dataDir string) *Store {
	if dataDir == "" {
		dataDir = DefaultDataDir
	}
	return &Store{
		DataDir: dataDir,
		Protect: ProtectBytes,
		Unprot:  UnprotectBytes,
	}
}

func (s *Store) CredentialsPath() string  { return filepath.Join(s.DataDir, CredentialsFileName) }
func (s *Store) CachedConfigPath() string { return filepath.Join(s.DataDir, CachedConfigFileName) }
func (s *Store) WallpaperPath() string    { return filepath.Join(s.DataDir, WallpaperFileName) }
func (s *Store) WallpaperMetaPath() string {
	return filepath.Join(s.DataDir, WallpaperMetaFileName)
}

func (s *Store) ensureDir() error {
	return os.MkdirAll(s.DataDir, 0o700)
}

func (s *Store) writeEncryptedJSON(path string, v any) error {
	if err := s.ensureDir(); err != nil {
		return err
	}
	raw, err := json.Marshal(v)
	if err != nil {
		return err
	}
	enc, err := s.Protect(raw)
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, enc, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func (s *Store) readEncryptedJSON(path string, out any) error {
	enc, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return ErrNotFound
		}
		return err
	}
	raw, err := s.Unprot(enc)
	if err != nil {
		return err
	}
	return json.Unmarshal(raw, out)
}

func (s *Store) SaveCredentials(c Credentials) error {
	return s.writeEncryptedJSON(s.CredentialsPath(), c)
}

func (s *Store) LoadCredentials() (Credentials, error) {
	var c Credentials
	err := s.readEncryptedJSON(s.CredentialsPath(), &c)
	return c, err
}

func (s *Store) DeleteCredentials() error {
	err := os.Remove(s.CredentialsPath())
	if os.IsNotExist(err) {
		return nil
	}
	return err
}

func (s *Store) HasCredentials() bool {
	_, err := os.Stat(s.CredentialsPath())
	return err == nil
}

func (s *Store) SaveCachedConfig(cfg CachedConfig) error {
	return s.writeEncryptedJSON(s.CachedConfigPath(), cfg)
}

func (s *Store) LoadCachedConfig() (CachedConfig, error) {
	var cfg CachedConfig
	err := s.readEncryptedJSON(s.CachedConfigPath(), &cfg)
	return cfg, err
}

// DownloadWallpaper fetches an HTTPS image/* URL (<= 5 MB) and caches it to wallpaper.bin.
func (s *Store) DownloadWallpaper(rawURL string, client *http.Client) (string, error) {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || u.Scheme != "https" || u.Host == "" {
		return "", fmt.Errorf("%w: wallpaper URL must use https", ErrInvalidWallpaper)
	}
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	resp, err := client.Get(u.String())
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("%w: status %d", ErrInvalidWallpaper, resp.StatusCode)
	}
	ct := strings.ToLower(strings.TrimSpace(strings.Split(resp.Header.Get("Content-Type"), ";")[0]))
	if ct != "image/jpeg" && ct != "image/png" && ct != "image/webp" {
		return "", fmt.Errorf("%w: unsupported content-type %q", ErrInvalidWallpaper, ct)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, MaxWallpaperBytes+1))
	if err != nil {
		return "", err
	}
	if len(data) == 0 || len(data) > MaxWallpaperBytes {
		return "", fmt.Errorf("%w: exceeds 5 MB cap", ErrInvalidWallpaper)
	}
	if err := s.ensureDir(); err != nil {
		return "", err
	}
	if err := os.WriteFile(s.WallpaperPath(), data, 0o600); err != nil {
		return "", err
	}
	_ = os.WriteFile(s.WallpaperMetaPath(), []byte(ct), 0o600)
	return ct, nil
}

// ReadWallpaper returns the cached wallpaper bytes and its content type.
func (s *Store) ReadWallpaper() ([]byte, string, error) {
	data, err := os.ReadFile(s.WallpaperPath())
	if err != nil {
		if os.IsNotExist(err) {
			return nil, "", ErrNotFound
		}
		return nil, "", err
	}
	ct := "image/jpeg"
	if meta, err := os.ReadFile(s.WallpaperMetaPath()); err == nil && len(meta) > 0 {
		ct = strings.TrimSpace(string(meta))
	}
	return data, ct, nil
}
