package timer

import (
	"sync"
	"syscall"
)

var (
	kernel32        = syscall.NewLazyDLL("kernel32.dll")
	getTickCount64P = kernel32.NewProc("GetTickCount64")
)

// DefaultTickCount64 returns monotonic milliseconds since system boot via Win32 GetTickCount64.
func DefaultTickCount64() uint64 {
	ret, _, _ := getTickCount64P.Call()
	return uint64(ret)
}

// MonotonicCountdown tracks remaining session seconds strictly in RAM using GetTickCount64.
type MonotonicCountdown struct {
	mu                 sync.Mutex
	tickFn             func() uint64
	active             bool
	anchorMonoMS       uint64
	anchorRemainingSec int64
}

// NewMonotonicCountdown creates a new wall-clock-proof countdown timer.
func NewMonotonicCountdown(tickFn func() uint64) *MonotonicCountdown {
	if tickFn == nil {
		tickFn = DefaultTickCount64
	}
	return &MonotonicCountdown{tickFn: tickFn}
}

// Set anchors the countdown to remainingSeconds at the current monotonic tick.
func (m *MonotonicCountdown) Set(remainingSeconds int64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if remainingSeconds < 0 {
		remainingSeconds = 0
	}
	m.active = true
	m.anchorMonoMS = m.tickFn()
	m.anchorRemainingSec = remainingSeconds
}

// Stop clears the active countdown.
func (m *MonotonicCountdown) Stop() {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.active = false
	m.anchorMonoMS = 0
	m.anchorRemainingSec = 0
}

// Remaining returns the current remaining seconds (never negative) and whether the timer is active.
func (m *MonotonicCountdown) Remaining() (int64, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.active {
		return 0, false
	}
	now := m.tickFn()
	var elapsedSec int64
	if now > m.anchorMonoMS {
		elapsedSec = int64((now - m.anchorMonoMS) / 1000)
	}
	rem := m.anchorRemainingSec - elapsedSec
	if rem < 0 {
		rem = 0
	}
	return rem, true
}

// GraceTimer tracks the post-expiry grace window before safe user-window cleanup runs.
type GraceTimer struct {
	mu          sync.Mutex
	tickFn      func() uint64
	active      bool
	startMonoMS uint64
	durationMS  uint64
}

// NewGraceTimer creates a monotonic grace timer.
func NewGraceTimer(tickFn func() uint64) *GraceTimer {
	if tickFn == nil {
		tickFn = DefaultTickCount64
	}
	return &GraceTimer{tickFn: tickFn}
}

// Start begins a grace countdown of graceMinutes (minimum 1 minute if <= 0).
func (g *GraceTimer) Start(graceMinutes int) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if graceMinutes <= 0 {
		graceMinutes = 5
	}
	g.active = true
	g.startMonoMS = g.tickFn()
	g.durationMS = uint64(graceMinutes) * 60 * 1000
}

// Cancel stops the grace timer immediately (e.g., when a customer extends or logs in).
func (g *GraceTimer) Cancel() {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.active = false
	g.startMonoMS = 0
	g.durationMS = 0
}

// IsActive returns whether a grace window is currently running.
func (g *GraceTimer) IsActive() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.active
}

// CheckExpired returns true once if the grace window has elapsed, and clears the timer.
func (g *GraceTimer) CheckExpired() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if !g.active {
		return false
	}
	now := g.tickFn()
	if now >= g.startMonoMS && (now-g.startMonoMS) >= g.durationMS {
		g.active = false
		return true
	}
	return false
}
