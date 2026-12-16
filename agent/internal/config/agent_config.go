package config

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
)

const AgentConfigFileName = "agent.json"

// AgentConfig holds non-secret installer-configured runtime settings.
type AgentConfig struct {
	APIBaseURL string `json:"api_base_url"`
}

// SaveAgentConfig persists installer-configured settings (such as a custom Cloud API URL)
// under dataDir/agent.json.
func SaveAgentConfig(dataDir, apiBaseURL string) error {
	if dataDir == "" {
		dataDir = DefaultDataDir
	}
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return err
	}
	cfg := AgentConfig{
		APIBaseURL: strings.TrimRight(strings.TrimSpace(apiBaseURL), "/"),
	}
	raw, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	path := filepath.Join(dataDir, AgentConfigFileName)
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

// LoadAgentConfig reads dataDir/agent.json if present. Returns an empty AgentConfig
// and nil error when the file does not exist.
func LoadAgentConfig(dataDir string) (AgentConfig, error) {
	if dataDir == "" {
		dataDir = DefaultDataDir
	}
	path := filepath.Join(dataDir, AgentConfigFileName)
	raw, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return AgentConfig{}, nil
		}
		return AgentConfig{}, err
	}
	var cfg AgentConfig
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return AgentConfig{}, err
	}
	cfg.APIBaseURL = strings.TrimRight(strings.TrimSpace(cfg.APIBaseURL), "/")
	return cfg, nil
}
