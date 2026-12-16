package main

import (
	"bufio"
	_ "embed"
	"flag"
	"fmt"
	"log"
	"os"
	"strings"

	"github.com/pisolite/agent/internal/config"
	"github.com/pisolite/agent/internal/installer"
)

//go:embed icon.ico
var embeddedIconICO []byte

var defaultAPIBaseURL = "http://localhost:3000"
var appVersion = "v0.1.0-dev"

func buildPreFlightOpts(dryRun bool) installer.PreFlightOptions {
	return installer.PreFlightOptions{
		InstallDir:      config.DefaultInstallDir,
		DataDir:         config.DefaultDataDir,
		APIBaseURL:      defaultAPIBaseURL,
		HasEmbeddedBins: len(embeddedAgent) > 0 && len(embeddedUI) > 0,
		HasWebView2Exe:  len(embeddedWebView2) > 0,
		RequireAdmin:    !dryRun,
	}
}

func main() {
	dryRun := flag.Bool("dry-run", false, "Run all pre-flight checks in CLI mode without modifying the system")
	silent := flag.Bool("silent", false, "Run unattended CLI installation without opening the GUI wizard")
	force := flag.Bool("force", false, "Skip interactive confirmation prompts (e.g. Deep Freeze warning)")
	preview := flag.Bool("preview", false, "Open the Setup Wizard UI in safe preview mode without modifying the system")
	flag.Parse()

	// Default mode (double-click or -preview): open modern WebView2 Setup Wizard (with Win32 fallback)
	if !*dryRun && !*silent {
		os.Exit(runWebViewWizard(*preview))
	}

	rep := installer.RunPreFlight(buildPreFlightOpts(*dryRun))

	// Headless CLI mode (--dry-run or --silent)
	fmt.Println("========================================")
	fmt.Println("  PisoLite PC Agent Installer")
	fmt.Printf("  Cloud API: %s\n", defaultAPIBaseURL)
	fmt.Println("========================================")

	fmt.Println("\nPre-flight checks:")
	for _, c := range rep.Checks {
		fmt.Printf("  [%s] %-26s %s\n", c.Status, c.Name+":", c.Message)
	}
	fmt.Println()

	if *dryRun {
		if rep.HasBlockingFailures() {
			fmt.Println("Dry-run completed with blocking failures (see [FAIL] items above).")
			os.Exit(1)
		}
		fmt.Println("Dry-run passed! System is ready for installation.")
		return
	}

	if rep.HasBlockingFailures() {
		log.Fatal("Installation aborted: resolve the [FAIL] pre-flight checks above and retry.")
	}

	if rep.FreezeDetected && !*force {
		fmt.Printf("WARNING: %s is running. Make sure this PC is THAWED before continuing.\n", rep.FreezeToolName)
		fmt.Print("Type YES to continue installation: ")
		reader := bufio.NewReader(os.Stdin)
		ans, _ := reader.ReadString('\n')
		if strings.TrimSpace(strings.ToUpper(ans)) != "YES" {
			fmt.Println("Installation cancelled by user.")
			os.Exit(1)
		}
	}

	fmt.Println("[1/5] Stopping any running PisoLite service or processes...")
	installer.StopExistingProcesses()

	if !rep.WebView2OK {
		fmt.Println("[2/5] Installing Microsoft Edge WebView2 Runtime...")
		if err := installer.InstallWebView2(embeddedWebView2); err != nil {
			log.Fatalf("Installation aborted: %v", err)
		}
	} else {
		fmt.Println("[2/5] Edge WebView2 Runtime already installed — skipping.")
	}

	fmt.Printf("[3/5] Extracting binaries to %s...\n", config.DefaultInstallDir)
	if err := installer.ExtractBinaries(config.DefaultInstallDir, embeddedAgent, embeddedUI); err != nil {
		log.Fatalf("Installation aborted: %v", err)
	}

	fmt.Println("[4/5] Registering PisoLite Windows Service & Apps/Features entry...")
	if err := installer.RegisterService(config.DefaultInstallDir); err != nil {
		installer.RollbackCleanInstall(rep.ExistingSvc, config.DefaultInstallDir)
		log.Fatalf("Installation aborted (rolled back): %v", err)
	}
	if err := installer.RegisterUninstallEntry(config.DefaultInstallDir); err != nil {
		installer.RollbackCleanInstall(rep.ExistingSvc, config.DefaultInstallDir)
		log.Fatalf("Installation aborted (rolled back): %v", err)
	}

	fmt.Println("[5/5] Starting PisoLite Windows Service...")
	if err := installer.StartService(); err != nil {
		installer.RollbackCleanInstall(rep.ExistingSvc, config.DefaultInstallDir)
		log.Fatalf("Service failed to start (rolled back): %v", err)
	}

	fmt.Println("\nPisoLite installation complete! The lockscreen/pairing UI will appear shortly.")
}
