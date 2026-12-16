package config

import "testing"

func TestSaveAndLoadAgentConfig(t *testing.T) {
	dir := t.TempDir()

	// Missing file returns empty config without error
	empty, err := LoadAgentConfig(dir)
	if err != nil {
		t.Fatalf("expected nil error for missing agent.json, got %v", err)
	}
	if empty.APIBaseURL != "" {
		t.Fatalf("expected empty APIBaseURL, got %q", empty.APIBaseURL)
	}

	// Save trims whitespace and trailing slash
	if err := SaveAgentConfig(dir, "  https://my-shop.example.com/  "); err != nil {
		t.Fatalf("SaveAgentConfig failed: %v", err)
	}

	loaded, err := LoadAgentConfig(dir)
	if err != nil {
		t.Fatalf("LoadAgentConfig failed: %v", err)
	}
	if loaded.APIBaseURL != "https://my-shop.example.com" {
		t.Fatalf("expected trimmed URL, got %q", loaded.APIBaseURL)
	}
}
