package offline

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/bcrypt"
)

const (
	// ChallengeAlphabet is the unambiguous 32-char alphabet shared with packages/shared.
	ChallengeAlphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
	ChallengeLength   = 4
	ChallengeTTL      = 3 * time.Minute
	TOTPWindowMinutes = 4

	MaxFailedAttempts = 5
	LockoutDuration   = 30 * time.Second
)

var (
	ErrInvalidSecret      = errors.New("invalid hex secret")
	ErrInvalidCode        = errors.New("invalid credentials")
	ErrRateLimited        = errors.New("rate limited")
	ErrNoActiveChallenge  = errors.New("no active challenge")
	ErrChallengeExpired   = errors.New("challenge expired")
	ErrReplayDetected     = errors.New("code already used")
	ErrNoRecoveryPassword = errors.New("recovery password not configured")
)

func decodeHexSecret(secretHex string) ([]byte, error) {
	clean := strings.TrimSpace(strings.ToLower(secretHex))
	if len(clean) == 0 || len(clean)%2 != 0 {
		return nil, ErrInvalidSecret
	}
	b, err := hex.DecodeString(clean)
	if err != nil {
		return nil, ErrInvalidSecret
	}
	return b, nil
}

func truncateHMACTo6Digits(mac []byte) string {
	if len(mac) < 4 {
		return "000000"
	}
	num := binary.BigEndian.Uint32(mac[:4]) & 0x7fffffff
	return fmt.Sprintf("%06d", num%1_000_000)
}

func computeHMAC(secret []byte, message string) []byte {
	h := hmac.New(sha256.New, secret)
	h.Write([]byte(message))
	return h.Sum(nil)
}

// GenerateTOTP generates a 6-digit numeric TOTP code for unixSec (60s bucket).
func GenerateTOTP(secretHex string, unixSec int64) (string, error) {
	secret, err := decodeHexSecret(secretHex)
	if err != nil {
		return "", err
	}
	bucket := unixSec / 60
	if unixSec < 0 && unixSec%60 != 0 {
		bucket--
	}
	mac := computeHMAC(secret, fmt.Sprintf("totp:%d", bucket))
	return truncateHMACTo6Digits(mac), nil
}

// VerifyTOTPStateless verifies a 6-digit TOTP code within ±windowMinutes.
func VerifyTOTPStateless(secretHex, code string, unixSec int64, windowMinutes int) bool {
	code = strings.TrimSpace(code)
	if len(code) != 6 {
		return false
	}
	for i := 0; i < 6; i++ {
		if code[i] < '0' || code[i] > '9' {
			return false
		}
	}
	secret, err := decodeHexSecret(secretHex)
	if err != nil {
		return false
	}
	baseBucket := unixSec / 60
	if unixSec < 0 && unixSec%60 != 0 {
		baseBucket--
	}
	for offset := -windowMinutes; offset <= windowMinutes; offset++ {
		expected := truncateHMACTo6Digits(computeHMAC(secret, fmt.Sprintf("totp:%d", baseBucket+int64(offset))))
		if subtle.ConstantTimeCompare([]byte(expected), []byte(code)) == 1 {
			return true
		}
	}
	return false
}

// GenerateChallengeResponse computes the 6-digit response for a 4-char challenge.
func GenerateChallengeResponse(secretHex, challenge string) (string, error) {
	norm := strings.ToUpper(strings.TrimSpace(challenge))
	if norm == "" {
		return "", errors.New("challenge code must not be empty")
	}
	secret, err := decodeHexSecret(secretHex)
	if err != nil {
		return "", err
	}
	mac := computeHMAC(secret, "chal:"+norm)
	return truncateHMACTo6Digits(mac), nil
}

// VerifyChallengeResponseStateless verifies a 6-digit challenge response.
func VerifyChallengeResponseStateless(secretHex, challenge, responseCode string) bool {
	responseCode = strings.TrimSpace(responseCode)
	if len(responseCode) != 6 {
		return false
	}
	for i := 0; i < 6; i++ {
		if responseCode[i] < '0' || responseCode[i] > '9' {
			return false
		}
	}
	expected, err := GenerateChallengeResponse(secretHex, challenge)
	if err != nil {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(expected), []byte(responseCode)) == 1
}

type activeChallenge struct {
	code      string
	expiresAt time.Time
}

// Verifier holds RAM-only replay guard, single active challenge slot, and brute-force throttle.
type Verifier struct {
	mu           sync.Mutex
	now          func() time.Time
	replayGuard  map[string]time.Time
	challenge    *activeChallenge
	failedCount  int
	lockedUntil  time.Time
}

// NewVerifier creates a stateful offline verifier.
func NewVerifier(nowFn func() time.Time) *Verifier {
	if nowFn == nil {
		nowFn = time.Now
	}
	return &Verifier{
		now:         nowFn,
		replayGuard: make(map[string]time.Time),
	}
}

func (v *Verifier) checkThrottleLocked(now time.Time) error {
	if !v.lockedUntil.IsZero() && now.Before(v.lockedUntil) {
		return ErrRateLimited
	}
	if !v.lockedUntil.IsZero() && !now.Before(v.lockedUntil) {
		v.lockedUntil = time.Time{}
		v.failedCount = 0
	}
	return nil
}

func (v *Verifier) recordFailureLocked(now time.Time) {
	v.failedCount++
	if v.failedCount >= MaxFailedAttempts {
		v.lockedUntil = now.Add(LockoutDuration)
	}
}

func (v *Verifier) clearFailuresLocked() {
	v.failedCount = 0
	v.lockedUntil = time.Time{}
}

func (v *Verifier) pruneReplayLocked(now time.Time) {
	for code, exp := range v.replayGuard {
		if now.After(exp) {
			delete(v.replayGuard, code)
		}
	}
}

// IssueChallenge replaces the single active RAM challenge slot and returns the 4-char code.
func (v *Verifier) IssueChallenge() (string, int, error) {
	var buf [ChallengeLength]byte
	alphaLen := big.NewInt(int64(len(ChallengeAlphabet)))
	for i := 0; i < ChallengeLength; i++ {
		n, err := rand.Int(rand.Reader, alphaLen)
		if err != nil {
			return "", 0, err
		}
		buf[i] = ChallengeAlphabet[n.Int64()]
	}
	code := string(buf[:])

	v.mu.Lock()
	defer v.mu.Unlock()
	v.challenge = &activeChallenge{
		code:      code,
		expiresAt: v.now().Add(ChallengeTTL),
	}
	return code, int(ChallengeTTL.Seconds()), nil
}

// VerifyTOTP checks a 6-digit TOTP code with replay guard and brute-force throttling.
func (v *Verifier) VerifyTOTP(secretHex, code string) error {
	v.mu.Lock()
	defer v.mu.Unlock()

	now := v.now()
	if err := v.checkThrottleLocked(now); err != nil {
		return err
	}
	v.pruneReplayLocked(now)

	norm := strings.TrimSpace(code)
	if _, used := v.replayGuard[norm]; used {
		v.recordFailureLocked(now)
		return ErrReplayDetected
	}
	if !VerifyTOTPStateless(secretHex, norm, now.Unix(), TOTPWindowMinutes) {
		v.recordFailureLocked(now)
		return ErrInvalidCode
	}

	v.replayGuard[norm] = now.Add(time.Duration(TOTPWindowMinutes*2+2) * time.Minute)
	v.clearFailuresLocked()
	return nil
}

// VerifyChallenge consumes the single active RAM challenge slot (pass or fail) and verifies the response.
func (v *Verifier) VerifyChallenge(secretHex, challengeCode, responseCode string) error {
	v.mu.Lock()
	defer v.mu.Unlock()

	now := v.now()
	if err := v.checkThrottleLocked(now); err != nil {
		return err
	}

	active := v.challenge
	// Always clear the active challenge slot on first verify attempt (pass or fail)
	v.challenge = nil

	if active == nil {
		v.recordFailureLocked(now)
		return ErrNoActiveChallenge
	}
	if now.After(active.expiresAt) {
		v.recordFailureLocked(now)
		return ErrChallengeExpired
	}
	if challengeCode != "" && !strings.EqualFold(strings.TrimSpace(challengeCode), active.code) {
		v.recordFailureLocked(now)
		return ErrInvalidCode
	}
	if !VerifyChallengeResponseStateless(secretHex, active.code, responseCode) {
		v.recordFailureLocked(now)
		return ErrInvalidCode
	}

	v.clearFailuresLocked()
	return nil
}

// VerifyRecoveryPassword verifies a plaintext recovery password against a bcrypt hash.
func (v *Verifier) VerifyRecoveryPassword(bcryptHash, password string) error {
	v.mu.Lock()
	defer v.mu.Unlock()

	now := v.now()
	if err := v.checkThrottleLocked(now); err != nil {
		return err
	}
	if strings.TrimSpace(bcryptHash) == "" {
		return ErrNoRecoveryPassword
	}
	if err := bcrypt.CompareHashAndPassword([]byte(bcryptHash), []byte(password)); err != nil {
		v.recordFailureLocked(now)
		return ErrInvalidCode
	}
	v.clearFailuresLocked()
	return nil
}
