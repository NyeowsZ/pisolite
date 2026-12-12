package lockdown

import "testing"

func TestShouldBlockKey(t *testing.T) {
	cases := []struct {
		name      string
		vk        uint32
		alt       bool
		ctrl      bool
		shift     bool
		win       bool
		wantBlock bool
	}{
		{"Left Win", vkLWin, false, false, false, false, true},
		{"Right Win", vkRWin, false, false, false, false, true},
		{"Alt+Tab", vkTab, true, false, false, false, true},
		{"Alt+F4", vkF4, true, false, false, false, true},
		{"Alt+Esc", vkEscape, true, false, false, false, true},
		{"Ctrl+Shift+Esc", vkEscape, false, true, true, false, true},
		{"Ctrl+Esc", vkEscape, false, true, false, false, true},
		{"Win+Tab", vkTab, false, false, false, true, true},
		{"Ctrl+Win+Right", vkRight, false, true, false, true, true},
		{"Normal Letter A", 0x41, false, false, false, false, false},
		{"Plain Tab", vkTab, false, false, false, false, false},
		{"Plain Escape", vkEscape, false, false, false, false, false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := ShouldBlockKey(tc.vk, tc.alt, tc.ctrl, tc.shift, tc.win)
			if got != tc.wantBlock {
				t.Fatalf("ShouldBlockKey() = %v, want %v", got, tc.wantBlock)
			}
		})
	}
}
