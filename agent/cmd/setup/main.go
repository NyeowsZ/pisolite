package main

import (
	"fmt"
	"log"

	"github.com/pisolite/agent/internal/config"
	"github.com/pisolite/agent/internal/installer"
)

func main() {
	fmt.Println("PisoLite Setup — Pre-flight checks")
	if !installer.IsWebView2Installed() {
		log.Println("Microsoft Edge WebView2 Runtime not detected. Run embedded bootstrapper when online.")
	}
	if len(embeddedAgent) == 0 || len(embeddedUI) == 0 {
		log.Println("Dev build (without -tags release_embed): skipping binary extraction.")
		return
	}
	if err := installer.ExtractBinaries(config.DefaultInstallDir, embeddedAgent, embeddedUI); err != nil {
		log.Fatalf("Failed to extract binaries: %v", err)
	}
	fmt.Printf("Extracted PisoLite binaries to %s\n", config.DefaultInstallDir)
}
