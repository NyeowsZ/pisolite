//go:build release_embed

package main

import _ "embed"

//go:embed embed/pisolite-agent.exe
var embeddedAgent []byte

//go:embed embed/pisolite-ui.exe
var embeddedUI []byte

//go:embed embed/MicrosoftEdgeWebview2Setup.exe
var embeddedWebView2 []byte
