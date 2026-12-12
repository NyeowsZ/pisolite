package offline

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"
)

const testSecretHex = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

func TestTOTPWindowAndParity(t *testing.T) {
	baseUnix := int64(1_700_000_000) // bucket = 28333333
	code, err := GenerateTOTP(testSecretHex, baseUnix)
	if err != nil {
		t.Fatalf("GenerateTOTP failed: %v", err)
	}
	if len(code) != 6 {
		t.Fatalf("expected 6 digits, got %q", code)
	}

	// Same bucket & ±4 min window
	if !VerifyTOTPStateless(testSecretHex, code, baseUnix, TOTPWindowMinutes) {
		t.Fatal("expected exact bucket to verify")
	}
	if !VerifyTOTPStateless(testSecretHex, code, baseUnix+4*60, TOTPWindowMinutes) {
		t.Fatal("expected +4 min to verify")
	}
	if !VerifyTOTPStateless(testSecretHex, code, baseUnix-4*60, TOTPWindowMinutes) {
		t.Fatal("expected -4 min to verify")
	}

	// Outside ±4 min window
	if VerifyTOTPStateless(testSecretHex, code, baseUnix+5*60, TOTPWindowMinutes) {
		t.Fatal("expected +5 min to fail")
	}
	if VerifyTOTPStateless(testSecretHex, code, baseUnix-5*60, TOTPWindowMinutes) {
		t.Fatal("expected -5 min to fail")
	}
}

func TestChallengeResponseCaseInsensitive(t *testing.T) {
	respUpper, err := GenerateChallengeResponse(testSecretHex, "A7K9")
	if err != nil {
		t.Fatalf("GenerateChallengeResponse failed: %v", err)
	}
	respLower, err := GenerateChallengeResponse(testSecretHex, " a7k9 ")
	if err != nil {
		t.Fatalf("GenerateChallengeResponse failed: %v", err)
	}
	if respUpper != respLower {
		t.Fatalf("expected case-insensitive match, got %q vs %q", respUpper, respLower)
	}
	if !VerifyChallengeResponseStateless(testSecretHex, "A7K9", respUpper) {
		t.Fatal("expected challenge response to verify")
	}
	if VerifyChallengeResponseStateless(testSecretHex, "B7K9", respUpper) {
		t.Fatal("expected wrong challenge to fail")
	}
}

func TestVerifierReplayAndSingleUseChallenge(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	v := NewVerifier(func() time.Time { return now })

	code, err := GenerateTOTP(testSecretHex, now.Unix())
	if err != nil {
		t.Fatal(err)
	}
	if err := v.VerifyTOTP(testSecretHex, code); err != nil {
		t.Fatalf("first TOTP verify failed: %v", err)
	}
	if err := v.VerifyTOTP(testSecretHex, code); err != ErrReplayDetected {
		t.Fatalf("expected ErrReplayDetected, got %v", err)
	}

	// Single-use challenge slot cleared on first attempt (even on failure)
	chal, ttl, err := v.IssueChallenge()
	if err != nil || len(chal) != ChallengeLength || ttl != 180 {
		t.Fatalf("IssueChallenge unexpected: %q %d %v", chal, ttl, err)
	}
	if err := v.VerifyChallenge(testSecretHex, chal, "000000"); err != ErrInvalidCode {
		t.Fatalf("expected ErrInvalidCode, got %v", err)
	}
	// Second attempt with valid response must fail because slot was cleared
	validResp, _ := GenerateChallengeResponse(testSecretHex, chal)
	if err := v.VerifyChallenge(testSecretHex, chal, validResp); err != ErrNoActiveChallenge {
		t.Fatalf("expected ErrNoActiveChallenge after failed attempt, got %v", err)
	}
}

func TestVerifierBruteForceThrottleAndRecovery(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	v := NewVerifier(func() time.Time { return now })

	hash, err := bcrypt.GenerateFromPassword([]byte("super-secret-recovery"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}

	for i := 0; i < MaxFailedAttempts; i++ {
		if err := v.VerifyRecoveryPassword(string(hash), "wrong-pass"); err != ErrInvalidCode {
			t.Fatalf("attempt %d: expected ErrInvalidCode, got %v", i+1, err)
		}
	}

	// 6th attempt must be rate limited even with the right password
	if err := v.VerifyRecoveryPassword(string(hash), "super-secret-recovery"); err != ErrRateLimited {
		t.Fatalf("expected ErrRateLimited, got %v", err)
	}

	// Advance 31 seconds -> cooldown expires -> valid password succeeds
	now = now.Add(31 * time.Second)
	if err := v.VerifyRecoveryPassword(string(hash), "super-secret-recovery"); err != nil {
		t.Fatalf("expected recovery password to succeed after cooldown, got %v", err)
	}
}

func TestSharedInteropVectorsParity(t *testing.T) {
	type interopVector struct {
		Name                      string `json:"name"`
		SecretHex                 string `json:"secret_hex"`
		UnixSec                   int64  `json:"unix_sec"`
		Challenge                 string `json:"challenge"`
		ExpectedTOTP              string `json:"expected_totp"`
		ExpectedChallengeResponse string `json:"expected_challenge_response"`
	}

	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "packages", "shared", "test-vectors", "offline-otp-vectors.json"))
	if err != nil {
		t.Fatalf("failed to read shared interop vectors: %v", err)
	}
	var vectors []interopVector
	if err := json.Unmarshal(raw, &vectors); err != nil {
		t.Fatalf("failed to parse interop vectors: %v", err)
	}
	if len(vectors) < 3 {
		t.Fatalf("expected at least 3 interop vectors, got %d", len(vectors))
	}

	for _, v := range vectors {
		t.Run(v.Name, func(t *testing.T) {
			gotTOTP, err := GenerateTOTP(v.SecretHex, v.UnixSec)
			if err != nil {
				t.Fatalf("GenerateTOTP failed: %v", err)
			}
			if gotTOTP != v.ExpectedTOTP {
				t.Fatalf("TOTP mismatch for %s: got %s, want %s", v.Name, gotTOTP, v.ExpectedTOTP)
			}
			gotChal, err := GenerateChallengeResponse(v.SecretHex, v.Challenge)
			if err != nil {
				t.Fatalf("GenerateChallengeResponse failed: %v", err)
			}
			if gotChal != v.ExpectedChallengeResponse {
				t.Fatalf("Challenge mismatch for %s: got %s, want %s", v.Name, gotChal, v.ExpectedChallengeResponse)
			}
		})
	}
}
