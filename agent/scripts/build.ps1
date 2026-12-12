# PisoLite Windows Agent & Single-.exe Installer Build Pipeline
# Usage:
#   $env:PISOLITE_API_BASE_URL = "https://your-shop.vercel.app"
#   powershell -ExecutionPolicy Bypass -File agent/scripts/build.ps1
param(
  [string]$ApiUrl = $env:PISOLITE_API_BASE_URL
)

$ErrorActionPreference = "Stop"

if ([string]::IsNullOrWhiteSpace($ApiUrl)) {
  $ApiUrl = "http://localhost:3000"
  Write-Warning "PISOLITE_API_BASE_URL not set; baking default API URL: $ApiUrl"
} else {
  $ApiUrl = $ApiUrl.TrimEnd("/")
  Write-Host "Baking Cloud API URL: $ApiUrl"
}

$GoExe = if (Get-Command go -ErrorAction SilentlyContinue) { "go" } else { "C:\Program Files\Go\bin\go.exe" }
$Root = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$AgentDir = Join-Path $Root "agent"
$DistDir = Join-Path $AgentDir "dist"
$EmbedDir = Join-Path $AgentDir "cmd\setup\embed"
$LdFlags = "-s -w -X main.defaultAPIBaseURL=$ApiUrl"

New-Item -ItemType Directory -Force -Path $DistDir | Out-Null
New-Item -ItemType Directory -Force -Path $EmbedDir | Out-Null

Write-Host "[1/5] Ensuring MicrosoftEdgeWebview2Setup.exe bootstrapper..."
$WebView2Exe = Join-Path $EmbedDir "MicrosoftEdgeWebview2Setup.exe"
if (-not (Test-Path $WebView2Exe)) {
  Write-Host "  Downloading official Evergreen WebView2 Bootstrapper..."
  Invoke-WebRequest -Uri "https://go.microsoft.com/fwlink/p/?LinkId=2124703" -OutFile $WebView2Exe -UseBasicParsing
}

Write-Host "[2/5] Building Tauri 2 Display UI (pisolite-ui.exe)..."
Push-Location $Root
pnpm --filter pc-ui tauri build -- --no-bundle
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "Tauri build failed" }
Pop-Location

Write-Host "[3/5] Building Go Windows Agent (pisolite-agent.exe)..."
Push-Location $AgentDir
& $GoExe build -ldflags="$LdFlags" -o (Join-Path $DistDir "pisolite-agent.exe") ./cmd/agent
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "Go agent build failed" }

Write-Host "[4/5] Staging binaries into cmd/setup/embed/..."
Copy-Item -Force (Join-Path $DistDir "pisolite-agent.exe") (Join-Path $EmbedDir "pisolite-agent.exe")

$UiCandidates = @(
  (Join-Path $Root "apps\pc-ui\src-tauri\target\release\pisolite-ui.exe")
)
if ($env:CARGO_TARGET_DIR) {
  $UiCandidates = @((Join-Path $env:CARGO_TARGET_DIR "release\pisolite-ui.exe")) + $UiCandidates
}
$SharedTarget = Join-Path $HOME ".cargo\shared-target\release\pisolite-ui.exe"
$UiCandidates += $SharedTarget

$UiExe = $UiCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $UiExe) {
  Pop-Location
  throw "Could not locate built pisolite-ui.exe in: $($UiCandidates -join ', ')"
}
Write-Host "  Found UI binary: $UiExe"
Copy-Item -Force $UiExe (Join-Path $EmbedDir "pisolite-ui.exe")

Write-Host "[5/5] Building Single-File Installer (PisoLite-Setup.exe)..."
$SetupDir = Join-Path $AgentDir "cmd\setup"
$SysoFile = Join-Path $SetupDir "rsrc_windows_amd64.syso"
$IconFile = Join-Path $SetupDir "icon.ico"
$ManifestFile = Join-Path $SetupDir "setup.exe.manifest"
if ((Test-Path $IconFile) -and (Test-Path $ManifestFile)) {
  Write-Host "  Embedding Windows icon + UAC requireAdministrator manifest..."
  & $GoExe run github.com/akavel/rsrc@latest -ico $IconFile -manifest $ManifestFile -arch amd64 -o $SysoFile
  if ($LASTEXITCODE -ne 0) { Pop-Location; throw "rsrc icon/manifest embedding failed" }
}
& $GoExe build -tags release_embed -ldflags="-H=windowsgui $LdFlags" -o (Join-Path $DistDir "PisoLite-Setup.exe") ./cmd/setup
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "PisoLite-Setup.exe build failed" }
Pop-Location

$SetupInfo = Get-Item (Join-Path $DistDir "PisoLite-Setup.exe")
Write-Host ("Build complete: {0} ({1:N2} MB)" -f $SetupInfo.FullName, ($SetupInfo.Length / 1MB))
