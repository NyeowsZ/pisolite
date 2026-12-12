import crypto from "node:crypto";

const BASE_URL = (process.env.MOCK_PC_API_URL ?? "http://localhost:3000").replace(
  /\/+$/,
  "",
);

async function postJson<T>(
  path: string,
  body?: unknown,
  headers?: Record<string, string>,
): Promise<{ status: number; data: T }> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(headers ?? {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, data: (await res.json()) as T };
}

async function getJson<T>(
  path: string,
  headers?: Record<string, string>,
): Promise<{ status: number; data: T }> {
  const res = await fetch(`${BASE_URL}${path}`, { headers });
  return { status: res.status, data: (await res.json()) as T };
}

async function main() {
  console.log(`[mock-pc] Connecting to ${BASE_URL}`);
  const bootId = crypto.randomUUID();

  const init = await postJson<{
    pair_code: string;
    claim_secret: string;
    expires_at: string;
  }>("/api/pc/pair/init");

  if (init.status !== 201) {
    throw new Error(`pair/init failed (${init.status}): ${JSON.stringify(init.data)}`);
  }

  console.log(`[mock-pc] PAIR CODE: ${init.data.pair_code}`);
  console.log(`[mock-pc] Link this PC in the Dev Web Controller, waiting...`);

  let deviceSecret = "";
  let pcId = "";

  while (!deviceSecret) {
    await new Promise((r) => setTimeout(r, 3000));
    const status = await getJson<{
      status: string;
      pc_id?: string;
      device_secret?: string;
    }>(`/api/pc/pair/status?pair_code=${init.data.pair_code}`, {
      "X-Claim-Secret": init.data.claim_secret,
    });

    if (status.status === 200 && status.data.status === "linked") {
      deviceSecret = status.data.device_secret!;
      pcId = status.data.pc_id!;
      console.log(`[mock-pc] Linked! pc_id=${pcId}`);
    }
  }

  const pcHeaders = { "X-Device-Secret": deviceSecret };
  const hs = await postJson<{
    signal_versions: { session_ver: number; config_ver: number; command_ver: number };
    snapshot: { session: unknown; config: unknown; commands: unknown[] };
  }>("/api/pc/handshake", { boot_id: bootId, local_state: "locked" }, pcHeaders);

  if (hs.status !== 200) {
    throw new Error(`handshake failed (${hs.status}): ${JSON.stringify(hs.data)}`);
  }

  console.log(`[mock-pc] Handshake OK. signal_versions=`, hs.data.signal_versions);
  await postJson("/api/pc/selftest", undefined, pcHeaders);
  console.log(`[mock-pc] Self-test ping sent. Entering 15s heartbeat loop...`);

  let versions = hs.data.signal_versions;

  setInterval(async () => {
    const hb = await postJson<{
      signal_versions: { session_ver: number; config_ver: number; command_ver: number };
    }>("/api/pc/heartbeat", { local_state: "locked" }, pcHeaders);

    if (hb.status === 401) {
      console.log("[mock-pc] Received 401 (DEVICE_UNLINKED). Exiting.");
      process.exit(0);
    }
    if (hb.status !== 200) {
      console.warn(`[mock-pc] Heartbeat status ${hb.status}:`, hb.data);
      return;
    }

    const next = hb.data.signal_versions;
    if (next.session_ver > versions.session_ver) {
      const s = await getJson("/api/pc/session", pcHeaders);
      console.log("[mock-pc] Session updated:", JSON.stringify(s.data));
    }
    if (next.config_ver > versions.config_ver) {
      const c = await getJson("/api/pc/config", pcHeaders);
      console.log("[mock-pc] Config updated:", JSON.stringify(c.data));
    }
    if (next.command_ver > versions.command_ver) {
      const cmds = await getJson<{ commands: Array<{ id: string; action: string }> }>(
        "/api/pc/commands",
        pcHeaders,
      );
      console.log("[mock-pc] Commands received:", JSON.stringify(cmds.data));
      for (const cmd of cmds.data.commands ?? []) {
        await postJson(`/api/pc/commands/${cmd.id}/ack`, undefined, pcHeaders);
      }
    }
    versions = next;
  }, 15_000);
}

main().catch((err) => {
  console.error("[mock-pc] Fatal:", err);
  process.exit(1);
});
