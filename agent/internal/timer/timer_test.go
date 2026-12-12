package timer

import "testing"

func TestMonotonicCountdown(t *testing.T) {
	var tick uint64 = 10_000
	cd := NewMonotonicCountdown(func() uint64 { return tick })

	if rem, active := cd.Remaining(); active || rem != 0 {
		t.Fatalf("expected inactive timer, got rem=%d active=%v", rem, active)
	}

	cd.Set(120)
	if rem, active := cd.Remaining(); !active || rem != 120 {
		t.Fatalf("expected 120s, got rem=%d active=%v", rem, active)
	}

	// Advance 45.9 seconds -> 75s remaining (integer division)
	tick += 45_900
	if rem, _ := cd.Remaining(); rem != 75 {
		t.Fatalf("expected 75s, got %d", rem)
	}

	// Advance past expiry -> clamps at 0
	tick += 200_000
	if rem, active := cd.Remaining(); !active || rem != 0 {
		t.Fatalf("expected clamped 0s active=true, got rem=%d active=%v", rem, active)
	}

	cd.Stop()
	if _, active := cd.Remaining(); active {
		t.Fatal("expected stopped timer to be inactive")
	}
}

func TestGraceTimer(t *testing.T) {
	var tick uint64 = 5_000
	gt := NewGraceTimer(func() uint64 { return tick })

	gt.Start(5)
	if !gt.IsActive() {
		t.Fatal("expected grace timer active")
	}

	// 4m 59s -> not expired
	tick += 4*60*1000 + 59_000
	if gt.CheckExpired() {
		t.Fatal("expected not expired yet")
	}

	// +1s -> expired once
	tick += 1_000
	if !gt.CheckExpired() {
		t.Fatal("expected expired at 5m")
	}
	if gt.IsActive() || gt.CheckExpired() {
		t.Fatal("expected cleared after expiry")
	}

	// Cancel prevents expiry
	gt.Start(2)
	gt.Cancel()
	tick += 10 * 60 * 1000
	if gt.CheckExpired() {
		t.Fatal("expected cancelled grace timer not to expire")
	}
}
