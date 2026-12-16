import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  buildWSUrl,
  isLockscreenMode,
  playLowTimePing,
  type IPCConfig,
  type PCMode,
  type WSEnvelope,
} from "../lib/ipc";

export interface AgentIPCState {
  cfg: IPCConfig | null;
  mode: PCMode;
  data: Record<string, unknown>;
  remaining: number;
  lowTimeAlert: boolean;
  showUninstall: boolean;
  setShowUninstall: (show: boolean) => void;
}

export function useAgentIPC(): AgentIPCState {
  const [cfg, setCfg] = useState<IPCConfig | null>(null);
  const [mode, setMode] = useState<PCMode>("LOCKED");
  const [data, setData] = useState<Record<string, unknown>>({});
  const [remaining, setRemaining] = useState<number>(0);
  const [lowTimeAlert, setLowTimeAlert] = useState<boolean>(false);
  const [showUninstall, setShowUninstall] = useState(false);

  useEffect(() => {
    invoke<IPCConfig>("get_ipc_config")
      .then((c) => setCfg(c))
      .catch(() => {
        setCfg({ port: 0, token: "" });
      });
  }, []);

  useEffect(() => {
    invoke("sync_windows_for_mode", { locked: isLockscreenMode(mode) }).catch(() => {});
  }, [mode]);

  useEffect(() => {
    if (!cfg || cfg.port === 0) return;

    let ws: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let closed = false;

    const connect = () => {
      if (closed) return;
      ws = new WebSocket(buildWSUrl(cfg));
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as WSEnvelope;
          if (msg.type === "STATE_UPDATE" && msg.mode) {
            setMode(msg.mode);
            setData(msg.data ?? {});
            if (typeof msg.data?.remaining_seconds === "number") {
              setRemaining(msg.data.remaining_seconds);
            }
            setLowTimeAlert(Boolean(msg.data?.low_time_alert));
          } else if (msg.type === "TIMER_TICK" && msg.data) {
            if (typeof msg.data.remaining_seconds === "number") {
              setRemaining(msg.data.remaining_seconds);
            }
            setLowTimeAlert(Boolean(msg.data.low_time_alert));
            if (msg.data.trigger_ping) {
              playLowTimePing();
            }
          } else if (msg.type === "UNINSTALL_PROMPT") {
            setShowUninstall(true);
            invoke("set_dialog_visible", { visible: true }).catch(() => {});
          }
        } catch {
          // Ignore malformed frame
        }
      };
      ws.onclose = () => {
        if (!closed) {
          timer = setTimeout(connect, 500);
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (timer) clearTimeout(timer);
      ws?.close();
    };
  }, [cfg]);

  return {
    cfg,
    mode,
    data,
    remaining,
    lowTimeAlert,
    showUninstall,
    setShowUninstall,
  };
}
