export type PCMode =
  | "PAIRING"
  | "SELFTEST"
  | "LOCKED"
  | "ACTIVE_GUEST"
  | "ACTIVE_MEMBER"
  | "PAUSED"
  | "MAINTENANCE"
  | "OFFLINE_UNLOCKED"
  | "SLOT_BLOCKED"
  | "ERROR_UNLOCKED";

export interface IPCConfig {
  port: number;
  token: string;
}

export interface StateSnapshot {
  mode: PCMode;
  seq: number;
  data: Record<string, unknown>;
}

export interface WSEnvelope {
  type: "STATE_UPDATE" | "TIMER_TICK" | "UNINSTALL_PROMPT";
  seq: number;
  mode?: PCMode;
  data?: Record<string, unknown>;
}

export interface IPCActionResult {
  ok: boolean;
  code?: string;
  message?: string;
  [key: string]: unknown;
}

export function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, "0")).join(":");
}

export function buildWSUrl(cfg: IPCConfig): string {
  return `ws://127.0.0.1:${cfg.port}/ipc/ws?token=${encodeURIComponent(cfg.token)}`;
}

export function buildWallpaperUrl(cfg: IPCConfig, rev?: number): string {
  const suffix = rev !== undefined ? `&rev=${rev}` : "";
  return `http://127.0.0.1:${cfg.port}/ipc/assets/wallpaper?token=${encodeURIComponent(cfg.token)}${suffix}`;
}

export function isLockscreenMode(mode: PCMode): boolean {
  return (
    mode === "PAIRING" ||
    mode === "SELFTEST" ||
    mode === "LOCKED" ||
    mode === "PAUSED" ||
    mode === "SLOT_BLOCKED"
  );
}

export async function ipcFetch<T extends IPCActionResult = IPCActionResult>(
  cfg: IPCConfig,
  path: string,
  options?: { method?: string; body?: unknown },
): Promise<T> {
  const res = await fetch(`http://127.0.0.1:${cfg.port}${path}`, {
    method: options?.method ?? "POST",
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      "Content-Type": "application/json",
    },
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  return (await res.json()) as T;
}

/**
 * Plays a short offline-safe low-time audio alert using Web Audio API.
 */
export function playLowTimePing(): void {
  if (typeof window === "undefined") return;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;
  try {
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.18, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch {
    // Ignore audio errors when autoplay/device unavailable
  }
}
