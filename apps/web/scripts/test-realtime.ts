import { createClient } from "@supabase/supabase-js";
import { mintOwnerRealtimeToken } from "../lib/jwt";
import { broadcastOwnerSignal } from "../lib/realtime";

async function main() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();

  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY missing");
  }

  const shopId = "00000000-0000-4000-8000-000000000099";
  const minted = await mintOwnerRealtimeToken(shopId);
  console.log("[test-realtime] Minted token for", minted.channel, "expires", minted.expiresAt);

  const client = createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  await client.realtime.setAuth(minted.token);

  const channel = client.channel(minted.channel, {
    config: { private: true },
  });

  const received = new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Timed out waiting for live WS broadcast event")),
      12_000,
    );

    channel.on("broadcast", { event: "pc_updated" }, (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });

    channel.subscribe(async (status, err) => {
      console.log("[test-realtime] WS status:", status, err ? err.message : "");
      if (status === "SUBSCRIBED") {
        const ok = await broadcastOwnerSignal(shopId, {
          event: "pc_updated",
          pc_id: "test-pc-probe",
        });
        console.log("[test-realtime] HTTP broadcast ok:", ok);
        if (!ok) {
          clearTimeout(timer);
          reject(new Error("broadcastOwnerSignal returned false"));
        }
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        clearTimeout(timer);
        reject(new Error(`Channel subscribe failed: ${status} ${err?.message ?? ""}`));
      }
    });
  });

  const msg = await received;
  console.log("[test-realtime] PASS — Received live WS broadcast:", JSON.stringify(msg));
  await client.removeChannel(channel);
  process.exit(0);
}

main().catch((err) => {
  console.error("[test-realtime] FAIL:", err);
  process.exit(1);
});
