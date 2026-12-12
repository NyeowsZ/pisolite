# PisoLite Windows Agent & Single-.exe Installer Build Pipeline
# Usage: pwsh -File agent/scripts/build.ps1
$ErrorActionPreference = "Stop"

$Root = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$AgentDir = Join-Path $Root "agent"
$DistDir = Join-Path $AgentDir "dist"
$EmbedDir = Join-Path $AgentDir "cmd\setup\embed"

New-Item -ItemType Directory -Force -Path $DistDir | Out-Null
New-Item -ItemType Directory -Force -Path $EmbedDir | Out-Null

Write-Host "[1/4] Building Tauri 2 Display UI (pisolite-ui.exe)..."
Push-Location $Root
pnpm --filter pc-ui tauri build -- --no-bundle
if ($LASTEXITCODE -ne 0) { throw "Tauri build failed" }
Pop-Location

Write-Host "[2/4] Building Go Windows Agent (pisolite-agent.exe)..."
Push-Location $AgentDir
go build -ldflags="-s -w" -o (Join-Path $DistDir "pisolite-agent.exe") ./cmd/agent
if ($LASTEXITCODE -ne 0) { throw "Go agent build failed" }

Write-Host "[3/4] Staging binaries into cmd/setup/embed/..."
Copy-Item -Force (Join-Path $DistDir "pisolite-agent.exe") (Join-Path $EmbedDir "pisolite-agent.exe")
$UiExe = Join-Path $Root "apps\pc-ui\src-tauri\target\release\pisolite-ui.exe"
if (Test-Path $UiExe) {
  Copy-Item -Force $UiExe (Join-Path $EmbedDir "pisolite-ui.exe")
}

Write-Host "[4/4] Building Single-File Installer (PisoLite-Setup.exe)..."
if ((Test-Path (Join-Path $EmbedDir "pisolite-ui.exe")) -and (Test-Path (Join-Path $EmbedDir "MicrosoftEdgeWebview2Setup.exe"))) {
  go build -tags release_embed -ldflags="-s -w" -o (Join-Path $DistDir "PisoLite-Setup.exe") ./cmd/setup
} else {
  Write-Warning "Skipping release_embed build: place MicrosoftEdgeWebview2Setup.exe in agent/cmd/setup/embed/ for full single-exe bundle."
  go build -ldflags="-s -w" -o (Join-Path $DistDir "PisoLite-Setup.exe") ./cmd/setup
}
Pop-Location

Write-Host "Build complete: $DistDir"
