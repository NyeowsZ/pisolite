import { useState } from "react";
import { buildWallpaperUrl, formatErrorMessage, ipcFetch, isLockscreenMode } from "./lib/ipc";
import { useAgentIPC } from "./hooks/useAgentIPC";
import { ActionBarView } from "./components/ActionBarView";
import { LockedScreenView } from "./components/LockedScreenView";
import { LockscreenStatusView } from "./components/LockscreenStatusView";
import { LockscreenModals } from "./components/LockscreenModals";
import type { BanInfo, TransferInfo } from "./types/agent";

export default function App() {
  const { cfg, mode, data, remaining, lowTimeAlert, showUninstall, setShowUninstall } =
    useAgentIPC();

  const [username, setUsername] = useState("");
  const [pin, setPin] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const [banInfo, setBanInfo] = useState<BanInfo | null>(null);
  const [transferInfo, setTransferInfo] = useState<TransferInfo | null>(null);
  const [showOfflineModal, setShowOfflineModal] = useState(false);

  const handleMemberLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cfg || cfg.port === 0 || loggingIn) return;
    setLoggingIn(true);
    setLoginError(null);
    setBanInfo(null);
    setTransferInfo(null);
    try {
      const res = await ipcFetch(cfg, "/ipc/member/login", {
        body: { username: username.trim(), pin },
      });
      if (!res.ok) {
        if (res.code === "ACCOUNT_BANNED") {
          setBanInfo({
            reason: String(res.reason ?? "Account suspended by shop owner."),
            balanceSeconds: Number(res.balance_seconds ?? 0),
          });
        } else if (res.code === "MEMBER_ACTIVE_ELSEWHERE") {
          setTransferInfo({
            activePcLabel: String(res.active_pc_label ?? "another PC"),
            sourceOffline: Boolean(res.source_offline),
          });
        } else {
          setLoginError(formatErrorMessage(res.message, res.code, "Login failed."));
        }
      } else {
        setUsername("");
        setPin("");
      }
    } catch {
      setLoginError("Unable to reach local agent");
    } finally {
      setLoggingIn(false);
    }
  };

  const handleConfirmTransfer = async () => {
    if (!cfg || cfg.port === 0 || transferring) return;
    setTransferring(true);
    try {
      const res = await ipcFetch(cfg, "/ipc/member/transfer-confirm", {
        body: { username: username.trim(), pin },
      });
      if (!res.ok) {
        setTransferInfo(null);
        setLoginError(formatErrorMessage(res.message, res.code, "Transfer failed."));
      } else {
        setTransferInfo(null);
        setUsername("");
        setPin("");
      }
    } catch {
      setTransferInfo(null);
      setLoginError("Transfer request failed");
    } finally {
      setTransferring(false);
    }
  };

  const pcLabel = String(data.pc_label ?? "PC-01");
  const shopName = String(data.shop_name ?? "PisoLite Shop");
  const isOnline = data.is_online !== false;
  const hasWallpaper = Boolean(data.has_wallpaper) && cfg !== null && cfg.port > 0;
  const wallpaperUrl = hasWallpaper ? buildWallpaperUrl(cfg, Number(data.wallpaper_rev ?? 0)) : null;

  if (!isLockscreenMode(mode)) {
    return (
      <ActionBarView
        cfg={cfg}
        mode={mode}
        data={data}
        shopName={shopName}
        pcLabel={pcLabel}
        remaining={remaining}
        lowTimeAlert={lowTimeAlert}
        showUninstall={showUninstall}
        setShowUninstall={setShowUninstall}
      />
    );
  }

  const modals = (
    <LockscreenModals
      cfg={cfg}
      banInfo={banInfo}
      onCloseBan={() => setBanInfo(null)}
      transferInfo={transferInfo}
      onCloseTransfer={() => setTransferInfo(null)}
      transferring={transferring}
      onConfirmTransfer={handleConfirmTransfer}
      showOfflineModal={showOfflineModal}
      onCloseOfflineModal={() => setShowOfflineModal(false)}
    />
  );

  if (mode === "LOCKED") {
    return (
      <LockedScreenView
        shopName={shopName}
        pcLabel={pcLabel}
        isOnline={isOnline}
        data={data}
        wallpaperUrl={wallpaperUrl}
        username={username}
        onUsernameChange={setUsername}
        pin={pin}
        onPinChange={setPin}
        loginError={loginError}
        loggingIn={loggingIn}
        onMemberLogin={handleMemberLogin}
        onOpenOfflineUnlock={() => setShowOfflineModal(true)}
        modals={modals}
      />
    );
  }

  return (
    <LockscreenStatusView
      cfg={cfg}
      mode={mode}
      shopName={shopName}
      pcLabel={pcLabel}
      isOnline={isOnline}
      data={data}
      remaining={remaining}
      wallpaperUrl={wallpaperUrl}
      onOpenOfflineUnlock={() => setShowOfflineModal(true)}
      modals={modals}
    />
  );
}
