import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildWallpaperUrl,
  buildWSUrl,
  formatCountdown,
  formatErrorMessage,
  isLockscreenMode,
} from "./ipc";

describe("pc-ui ipc helpers", () => {
  it("formats countdown seconds as HH:MM:SS and clamps negatives", () => {
    assert.equal(formatCountdown(0), "00:00:00");
    assert.equal(formatCountdown(59), "00:00:59");
    assert.equal(formatCountdown(3661), "01:01:01");
    assert.equal(formatCountdown(-42), "00:00:00");
  });

  it("builds loopback WS and wallpaper URLs with encoded token", () => {
    const cfg = { port: 51234, token: "abc+123" };
    assert.equal(
      buildWSUrl(cfg),
      "ws://127.0.0.1:51234/ipc/ws?token=abc%2B123",
    );
    assert.equal(
      buildWallpaperUrl(cfg, 4),
      "http://127.0.0.1:51234/ipc/assets/wallpaper?token=abc%2B123&rev=4",
    );
  });

  it("classifies lockscreen vs actionbar modes accurately", () => {
    assert.equal(isLockscreenMode("PAIRING"), true);
    assert.equal(isLockscreenMode("SELFTEST"), true);
    assert.equal(isLockscreenMode("LOCKED"), true);
    assert.equal(isLockscreenMode("PAUSED"), true);
    assert.equal(isLockscreenMode("SLOT_BLOCKED"), true);

    assert.equal(isLockscreenMode("ACTIVE_GUEST"), false);
    assert.equal(isLockscreenMode("ACTIVE_MEMBER"), false);
    assert.equal(isLockscreenMode("MAINTENANCE"), false);
    assert.equal(isLockscreenMode("OFFLINE_UNLOCKED"), false);
    assert.equal(isLockscreenMode("ERROR_UNLOCKED"), false);
  });

  it("normalizes lowercase, prefixed, and coded error messages into sentence case", () => {
    assert.equal(
      formatErrorMessage("invalid username or pin"),
      "Invalid username or PIN",
    );
    assert.equal(
      formatErrorMessage("api error 401 (Unauthorized): invalid totp code"),
      "Invalid TOTP code",
    );
    assert.equal(
      formatErrorMessage("", "INVALID_CREDENTIALS"),
      "Invalid username or PIN.",
    );
    assert.equal(
      formatErrorMessage("SESSION_NOT_FOUND"),
      "Session not found",
    );
    assert.equal(
      formatErrorMessage("", "", "Login failed."),
      "Login failed.",
    );
  });
});
