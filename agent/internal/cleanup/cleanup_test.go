package cleanup

import "testing"

func TestIsProtectedProcess(t *testing.T) {
	protected := []string{
		"",
		`C:\Windows\System32\svchost.exe`,
		`C:\WINDOWS\explorer.exe`,
		`C:\Program Files\Faronics\Deep Freeze\DFServ.exe`,
		`C:\Program Files\Faronics\FrzState2k.exe`,
		`C:\Program Files\ShadowDefender\ShadowDefender.exe`,
		`C:\Program Files\PisoLite\pisolite-agent.exe`,
		`C:\Program Files\PisoLite\pisolite-ui.exe`,
		`C:\Program Files (x86)\Microsoft\EdgeWebView\Application\msedgewebview2.exe`,
	}
	for _, p := range protected {
		if !IsProtectedProcess(p) {
			t.Errorf("expected %q to be protected", p)
		}
	}

	closable := []string{
		`C:\Program Files\Google\Chrome\Application\chrome.exe`,
		`C:\Riot Games\VALORANT\live\VALORANT.exe`,
		`C:\Users\Player\AppData\Local\Discord\Discord.exe`,
		`D:\Games\Dota2\dota2.exe`,
	}
	for _, p := range closable {
		if IsProtectedProcess(p) {
			t.Errorf("expected %q to be closable, not protected", p)
		}
	}
}
