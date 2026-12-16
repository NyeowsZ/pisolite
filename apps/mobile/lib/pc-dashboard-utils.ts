import type { PcDto, RatePreset, SalesEntryDto } from "@pisolite/shared";
import type { RealtimeClientStatus } from "./realtime-client";

export type PcStatusBadgeTone =
  | "success"
  | "muted"
  | "warning"
  | "info"
  | "destructive";

export interface PcStatusClassification {
  label: string;
  tone: PcStatusBadgeTone;
  isLowTime: boolean;
  isOnline: boolean;
  isActiveSession: boolean;
}

export interface DashboardKpiSummary {
  totalPcs: number;
  onlinePcs: number;
  activeSessions: number;
  inUsePcs: number;
  pausedPcs: number;
  offlinePcs: number;
  todayRevenuePesos: number;
  pendingOfflineGrants: number;
}

export interface RealtimeBadgeInfo {
  label: "Live" | "Polling" | "Offline";
  tone: "success" | "warning" | "destructive";
}

export type GrantValidationResult =
  | { ok: true; minutes: number; amountPesos: number }
  | { ok: false; error: string };

export const LOW_TIME_THRESHOLD_SECONDS = 60;

export const DEFAULT_DASHBOARD_RATE_PRESETS: ReadonlyArray<RatePreset> = [
  { id: "default-30m", label: "30m", minutes: 30, amount_pesos: 10, version: 1 },
  { id: "default-1h", label: "1h", minutes: 60, amount_pesos: 20, version: 1 },
  { id: "default-2h", label: "2h", minutes: 120, amount_pesos: 35, version: 1 },
  { id: "default-3h", label: "3h", minutes: 180, amount_pesos: 50, version: 1 },
];

/**
 * Computes wall-clock anchored remaining seconds so countdowns never drift
 * when the app is backgrounded or suspended.
 */
export function computeWallClockRemainingSeconds(
  baseRemainingSeconds: number,
  syncedAtMs: number,
  nowMs: number,
  isTicking: boolean,
): number {
  const safeBase = Number.isFinite(baseRemainingSeconds)
    ? Math.max(0, Math.floor(baseRemainingSeconds))
    : 0;

  if (!isTicking) {
    return safeBase;
  }

  const elapsedMs = Math.max(0, nowMs - syncedAtMs);
  const elapsedSeconds = Math.floor(elapsedMs / 1000);
  return Math.max(0, safeBase - elapsedSeconds);
}

/**
 * Formats seconds as HH:MM:SS for tabular-nums display.
 */
export function formatRemainingTime(totalSeconds: number): string {
  const clamped = Number.isFinite(totalSeconds)
    ? Math.max(0, Math.floor(totalSeconds))
    : 0;
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;

  const hh = String(hours).padStart(2, "0");
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

/**
 * Formats a Philippine Peso amount cleanly with thousands separators.
 */
export function formatPeso(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const isWhole = Math.abs(safe - Math.round(safe)) < 0.005;
  const fixed = isWhole ? Math.round(safe).toString() : safe.toFixed(2);
  const [intPart, decPart] = fixed.split(".");
  const sign = intPart!.startsWith("-") ? "-" : "";
  const digits = sign ? intPart!.slice(1) : intPart!;
  const withCommas = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return decPart ? `${sign}₱${withCommas}.${decPart}` : `${sign}₱${withCommas}`;
}

/**
 * Classifies a PC's operational state into PisoLite's 6-state badge system.
 */
export function classifyPcStatus(
  pc: PcDto,
  liveRemainingSeconds?: number,
): PcStatusClassification {
  if (pc.status === "in_use") {
    const remaining =
      liveRemainingSeconds !== undefined
        ? liveRemainingSeconds
        : pc.active_session?.remaining_seconds;
    const isLowTime =
      remaining !== undefined && remaining <= LOW_TIME_THRESHOLD_SECONDS;

    return {
      label: isLowTime ? "Low Time" : "In Use",
      tone: isLowTime ? "destructive" : "success",
      isLowTime,
      isOnline: true,
      isActiveSession: true,
    };
  }

  if (pc.status === "paused") {
    return {
      label: "Paused",
      tone: "warning",
      isLowTime: false,
      isOnline: true,
      isActiveSession: true,
    };
  }

  if (pc.status === "locked") {
    return {
      label: "Locked",
      tone: "muted",
      isLowTime: false,
      isOnline: true,
      isActiveSession: false,
    };
  }

  if (pc.status === "offline_unlocked") {
    return {
      label: "Offline Unlocked",
      tone: "warning",
      isLowTime: false,
      isOnline: false,
      isActiveSession: false,
    };
  }

  if (pc.status === "maintenance") {
    return {
      label: "Maintenance",
      tone: "info",
      isLowTime: false,
      isOnline: true,
      isActiveSession: false,
    };
  }

  return {
    label: "Offline",
    tone: "destructive",
    isLowTime: false,
    isOnline: false,
    isActiveSession: false,
  };
}

/**
 * Returns a concise subtitle describing who is currently using the PC or its idle state.
 */
export function getSessionDisplayLabel(pc: PcDto): string {
  if (pc.active_session) {
    if (pc.active_session.type === "member") {
      const username = pc.active_session.member_username?.trim();
      return username ? `Member: ${username}` : "Member Session";
    }
    return "Guest Session";
  }

  if (pc.status === "maintenance") {
    return "Maintenance Mode";
  }
  if (pc.status === "offline_unlocked") {
    return "Unlocked via Offline Code";
  }
  if (pc.status === "offline") {
    return "PC Disconnected";
  }
  return "Ready for customer";
}

/**
 * Aggregates top-level KPI metrics for the Live PC Dashboard.
 */
export function aggregateDashboardKpis(
  pcs: ReadonlyArray<PcDto>,
  todayRevenuePesos: number,
  pendingOfflineGrants: number,
): DashboardKpiSummary {
  let onlinePcs = 0;
  let activeSessions = 0;
  let inUsePcs = 0;
  let pausedPcs = 0;
  let offlinePcs = 0;

  for (const pc of pcs) {
    const classified = classifyPcStatus(pc);
    if (classified.isOnline) {
      onlinePcs += 1;
    } else {
      offlinePcs += 1;
    }
    if (classified.isActiveSession) {
      activeSessions += 1;
    }
    if (pc.status === "in_use") {
      inUsePcs += 1;
    } else if (pc.status === "paused") {
      pausedPcs += 1;
    }
  }

  return {
    totalPcs: pcs.length,
    onlinePcs,
    activeSessions,
    inUsePcs,
    pausedPcs,
    offlinePcs,
    todayRevenuePesos: Number.isFinite(todayRevenuePesos)
      ? Math.max(0, todayRevenuePesos)
      : 0,
    pendingOfflineGrants: Number.isFinite(pendingOfflineGrants)
      ? Math.max(0, Math.floor(pendingOfflineGrants))
      : 0,
  };
}

/**
 * Maps RealtimeClientStatus to the dashboard connection pill.
 */
export function getRealtimeBadgeInfo(
  status: RealtimeClientStatus,
): RealtimeBadgeInfo {
  if (status === "subscribed") {
    return { label: "Live", tone: "success" };
  }
  if (status === "idle" || status === "backgrounded") {
    return { label: "Offline", tone: "destructive" };
  }
  return { label: "Polling", tone: "warning" };
}

/**
 * Validates custom minutes and PHP amount input for the PC Control Sheet.
 */
export function validateGrantInput(
  minutesRaw: string,
  amountRaw: string,
): GrantValidationResult {
  const trimmedMin = minutesRaw.trim();
  const trimmedAmt = amountRaw.trim();

  if (!trimmedMin) {
    return { ok: false, error: "Enter minutes to grant." };
  }
  const minutes = Number(trimmedMin);
  if (!Number.isFinite(minutes) || !Number.isInteger(minutes) || minutes <= 0) {
    return { ok: false, error: "Minutes must be a positive whole number." };
  }
  if (minutes > 1440) {
    return { ok: false, error: "Maximum single grant is 1440 minutes (24h)." };
  }

  const amountPesos = trimmedAmt === "" ? 0 : Number(trimmedAmt);
  if (!Number.isFinite(amountPesos) || amountPesos < 0) {
    return { ok: false, error: "Amount must be 0 or greater." };
  }

  return {
    ok: true,
    minutes,
    amountPesos: Math.round(amountPesos * 100) / 100,
  };
}

/**
 * Returns shop-configured rate presets when available, or sensible PisoLite defaults.
 */
export function resolveRatePresets(
  shopPresets?: ReadonlyArray<RatePreset> | null,
): ReadonlyArray<RatePreset> {
  if (shopPresets && shopPresets.length > 0) {
    return shopPresets;
  }
  return DEFAULT_DASHBOARD_RATE_PRESETS;
}

/**
 * Computes the local start-of-day ISO timestamp for querying today's sales.
 */
export function getStartOfTodayIso(now: Date = new Date()): string {
  const start = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    0,
    0,
    0,
    0,
  );
  return start.toISOString();
}

export type PcStatusFilter =
  | "all"
  | "in_use"
  | "locked"
  | "paused"
  | "maintenance"
  | "offline";

export type PcStatusCounts = Record<PcStatusFilter, number>;

/**
 * Classifies whether a PC matches a given dashboard status filter pill.
 */
export function matchesPcStatusFilter(
  pc: PcDto,
  filter: PcStatusFilter,
): boolean {
  if (filter === "all") return true;
  if (filter === "maintenance") {
    return Boolean(pc.is_maintenance) || pc.status === "maintenance";
  }
  if (filter === "offline") {
    return pc.status === "offline";
  }
  if (filter === "paused") {
    return pc.status === "paused" || pc.active_session?.status === "paused";
  }
  if (filter === "in_use") {
    return pc.status === "in_use" && pc.active_session?.status !== "paused";
  }
  if (filter === "locked") {
    return pc.status === "locked" && !pc.is_maintenance;
  }
  return false;
}

/**
 * Filters a list of PCs by the active status filter pill.
 */
export function filterPcsByStatus(
  pcs: ReadonlyArray<PcDto>,
  filter: PcStatusFilter,
): PcDto[] {
  if (filter === "all") return [...pcs];
  return pcs.filter((pc) => matchesPcStatusFilter(pc, filter));
}

/**
 * Computes live badge counts for every PC status filter pill.
 */
export function computePcStatusCounts(
  pcs: ReadonlyArray<PcDto>,
): PcStatusCounts {
  const counts: PcStatusCounts = {
    all: pcs.length,
    in_use: 0,
    locked: 0,
    paused: 0,
    maintenance: 0,
    offline: 0,
  };

  for (const pc of pcs) {
    if (matchesPcStatusFilter(pc, "in_use")) counts.in_use += 1;
    if (matchesPcStatusFilter(pc, "locked")) counts.locked += 1;
    if (matchesPcStatusFilter(pc, "paused")) counts.paused += 1;
    if (matchesPcStatusFilter(pc, "maintenance")) counts.maintenance += 1;
    if (matchesPcStatusFilter(pc, "offline")) counts.offline += 1;
  }

  return counts;
}

function getPcSortPriority(pc: PcDto): number {
  if (pc.status === "in_use" && pc.active_session?.status !== "paused") {
    const rem = pc.active_session?.remaining_seconds;
    if (typeof rem === "number" && rem <= 60) return 0; // Low time first
    return 1; // Active in_use
  }
  if (pc.status === "paused" || pc.active_session?.status === "paused") {
    return 2;
  }
  if (pc.is_maintenance || pc.status === "maintenance") {
    return 4;
  }
  if (pc.status === "offline") {
    return 5;
  }
  return 3; // Locked / Ready
}

/**
 * Sorts PCs by operational priority (low-time -> active -> paused -> ready -> maintenance -> offline),
 * then by keypad_number / natural label order.
 */
export function sortPcsForGrid(pcs: ReadonlyArray<PcDto>): PcDto[] {
  return [...pcs].sort((a, b) => {
    const prioDiff = getPcSortPriority(a) - getPcSortPriority(b);
    if (prioDiff !== 0) return prioDiff;

    const aNum = a.keypad_number ?? Number.MAX_SAFE_INTEGER;
    const bNum = b.keypad_number ?? Number.MAX_SAFE_INTEGER;
    if (aNum !== bNum) return aNum - bNum;

    return a.label.localeCompare(b.label, undefined, { numeric: true });
  });
}

/**
 * Aggregates today's sales entries into an ordered array of hourly peso totals
 * suitable for a compact sparkline graph (returns at least 6 buckets up to current hour).
 */
export function buildHourlySalesSparkline(
  entries: ReadonlyArray<Pick<SalesEntryDto, "amount_pesos" | "created_at">>,
  now: Date = new Date(),
): number[] {
  const currentHour = Math.max(5, Math.min(23, now.getHours()));
  const bucketCount = currentHour + 1;
  const buckets = new Array<number>(bucketCount).fill(0);

  for (const entry of entries) {
    const dt = new Date(entry.created_at);
    if (Number.isNaN(dt.getTime())) continue;
    const hr = dt.getHours();
    if (hr >= 0 && hr < bucketCount) {
      buckets[hr] = (buckets[hr] ?? 0) + Math.max(0, entry.amount_pesos || 0);
    }
  }

  // Return last 12 buckets (or all if fewer) so the sparkline stays readable
  return buckets.length > 12 ? buckets.slice(buckets.length - 12) : buckets;
}
