import type { PcDto } from "@pisolite/shared";

export const MOCK_TODAY_REVENUE_PESOS = 1485;
export const MOCK_SALES_SPARKLINE: readonly number[] = [
  40, 85, 120, 95, 160, 210, 175, 240, 190, 170,
];

export function createMockPcFleet(): PcDto[] {
  const nowIso = new Date().toISOString();
  return [
    {
      id: "mock-pc-1",
      label: "PC-01",
      keypad_number: 1,
      status: "in_use",
      is_maintenance: false,
      last_heartbeat_at: nowIso,
      active_session: {
        id: "mock-sess-1",
        type: "member",
        status: "active",
        remaining_seconds: 48,
      },
    },
    {
      id: "mock-pc-2",
      label: "PC-02",
      keypad_number: 2,
      status: "in_use",
      is_maintenance: false,
      last_heartbeat_at: nowIso,
      active_session: {
        id: "mock-sess-2",
        type: "member",
        status: "active",
        remaining_seconds: 5420,
      },
    },
    {
      id: "mock-pc-3",
      label: "PC-03",
      keypad_number: 3,
      status: "in_use",
      is_maintenance: false,
      last_heartbeat_at: nowIso,
      active_session: {
        id: "mock-sess-3",
        type: "guest",
        status: "active",
        remaining_seconds: 1845,
      },
    },
    {
      id: "mock-pc-4",
      label: "PC-04",
      keypad_number: 4,
      status: "paused",
      is_maintenance: false,
      last_heartbeat_at: nowIso,
      active_session: {
        id: "mock-sess-4",
        type: "member",
        status: "paused",
        remaining_seconds: 2130,
      },
    },
    {
      id: "mock-pc-5",
      label: "PC-05",
      keypad_number: 5,
      status: "locked",
      is_maintenance: false,
      last_heartbeat_at: nowIso,
      active_session: null,
    },
    {
      id: "mock-pc-6",
      label: "PC-06",
      keypad_number: 6,
      status: "locked",
      is_maintenance: false,
      last_heartbeat_at: nowIso,
      active_session: null,
    },
    {
      id: "mock-pc-7",
      label: "PC-07",
      keypad_number: 7,
      status: "maintenance",
      is_maintenance: true,
      last_heartbeat_at: nowIso,
      active_session: null,
    },
    {
      id: "mock-pc-8",
      label: "PC-08",
      keypad_number: 8,
      status: "offline",
      is_maintenance: false,
      last_heartbeat_at: null,
      active_session: null,
    },
    {
      id: "mock-pc-9",
      label: "PC-09",
      keypad_number: 9,
      status: "offline",
      is_maintenance: false,
      last_heartbeat_at: null,
      active_session: {
        id: "mock-sess-9",
        type: "guest",
        status: "paused",
        remaining_seconds: 900,
      },
    },
  ];
}
