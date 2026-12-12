"use client";

import { useEffect, useState } from "react";
import {
  CheckCircleIcon,
  ComputerDesktopIcon,
  ExclamationTriangleIcon,
  QrCodeIcon,
} from "@heroicons/react/24/outline";
import type { PcDto } from "@pisolite/shared";
import {
  ownerApi,
  suggestNextKeypadNumber,
  type OwnerLinkPcResponse,
  type OwnerRequestContext,
} from "@/lib/api-client";
import { BTN_PRIMARY, BTN_SECONDARY, INPUT_BASE, Modal, Spinner } from "./ui";

export function LinkPcModal({
  open,
  onClose,
  pcs,
  requestCtx,
  onLinked,
}: {
  open: boolean;
  onClose: () => void;
  pcs: PcDto[];
  requestCtx: OwnerRequestContext;
  onLinked: (res: OwnerLinkPcResponse) => void;
}) {
  const [pairCode, setPairCode] = useState("");
  const [label, setLabel] = useState("");
  const [keypadNumber, setKeypadNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [linkedResult, setLinkedResult] = useState<OwnerLinkPcResponse | null>(
    null,
  );

  useEffect(() => {
    if (open) {
      const suggested = suggestNextKeypadNumber(pcs);
      setPairCode("");
      setLabel(`PC-${String(suggested).padStart(2, "0")}`);
      setKeypadNumber(String(suggested));
      setErrorMsg(null);
      setLinkedResult(null);
    }
  }, [open, pcs]);

  const linkedLivePc = linkedResult
    ? pcs.find((p) => p.id === linkedResult.pc.id)
    : null;
  const selfTestReady =
    Boolean(linkedLivePc) && linkedLivePc?.status !== "offline";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    try {
      const parsedKeypad =
        keypadNumber.trim() === "" ? null : Number(keypadNumber.trim());
      const res = await ownerApi.linkPc(
        {
          pair_code: pairCode.trim().toUpperCase(),
          label: label.trim(),
          keypad_number: parsedKeypad,
        },
        requestCtx,
      );
      setLinkedResult(res);
      onLinked(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to link PC");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={linkedResult ? `Linked ${linkedResult.pc.label}` : "Link New PC"}
      description={
        linkedResult
          ? "Offline OTP secret has been saved to this browser's local cache."
          : "Enter the pairing code displayed on the PC's PisoLite lockscreen."
      }
      maxWidth="max-w-md"
    >
      {linkedResult ? (
        <div className="space-y-4">
          {linkedResult.slot_warning ? (
            <div className="rounded-input bg-warning/15 p-4 text-sm text-foreground">
              <div className="flex items-start gap-2.5">
                <ExclamationTriangleIcon className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
                <div>
                  <p className="font-semibold text-warning">
                    Active PC Slot Limit Reached
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {linkedResult.slot_warning.message} The PC is linked, but it
                    will stay unlocked in slot-blocked state until another PC goes
                    offline or your plan is upgraded.
                  </p>
                </div>
              </div>
            </div>
          ) : selfTestReady ? (
            <div className="rounded-input bg-success/15 p-4 text-sm text-foreground">
              <div className="flex items-start gap-2.5">
                <CheckCircleIcon className="mt-0.5 h-5 w-5 shrink-0 text-success" />
                <div>
                  <p className="font-semibold text-success">
                    PC Online &amp; Ready
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {linkedResult.pc.label} passed handshake and is now reporting
                    status{" "}
                    <span className="font-medium text-foreground">
                      {linkedLivePc?.status}
                    </span>
                    .
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-input bg-info/12 p-4 text-sm text-foreground">
              <div className="flex items-start gap-2.5">
                <Spinner className="mt-0.5 h-5 w-5 shrink-0 text-info" />
                <div>
                  <p className="font-semibold text-info">
                    Waiting for PC self-test...
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    The PC agent will claim its device secret automatically within
                    a few seconds and transition to Locked.
                  </p>
                </div>
              </div>
            </div>
          )}

          <div className="rounded-input border border-border bg-muted/40 p-3.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">PC Label</span>
              <span className="font-mono font-semibold tabular-nums text-foreground">
                {linkedResult.pc.label}
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <span className="text-muted-foreground">Keypad Number</span>
              <span className="font-mono font-semibold tabular-nums text-foreground">
                {linkedResult.pc.keypad_number !== null
                  ? `#${linkedResult.pc.keypad_number}`
                  : "Unassigned"}
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <span className="text-muted-foreground">Offline OTP Secret</span>
              <span className="font-medium text-success">Cached locally</span>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                const suggested = suggestNextKeypadNumber(pcs);
                setLinkedResult(null);
                setPairCode("");
                setLabel(`PC-${String(suggested).padStart(2, "0")}`);
                setKeypadNumber(String(suggested));
              }}
              className={BTN_SECONDARY}
            >
              Link Another PC
            </button>
            <button type="button" onClick={onClose} className={BTN_PRIMARY}>
              Done
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="link-pair-code"
              className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
            >
              <QrCodeIcon className="h-4 w-4" />
              Pairing Code
            </label>
            <input
              id="link-pair-code"
              type="text"
              value={pairCode}
              onChange={(e) => setPairCode(e.target.value.toUpperCase())}
              required
              minLength={4}
              maxLength={32}
              placeholder="e.g. A7K9M2"
              autoFocus
              className={`mt-1.5 font-mono uppercase tracking-widest ${INPUT_BASE}`}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="link-pc-label"
                className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
              >
                <ComputerDesktopIcon className="h-4 w-4" />
                PC Label
              </label>
              <input
                id="link-pc-label"
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                required
                maxLength={40}
                placeholder="PC-01"
                className={`mt-1.5 font-mono ${INPUT_BASE}`}
              />
            </div>

            <div>
              <label
                htmlFor="link-keypad-num"
                className="block text-xs font-medium text-muted-foreground"
              >
                Keypad # (optional)
              </label>
              <input
                id="link-keypad-num"
                type="number"
                value={keypadNumber}
                onChange={(e) => setKeypadNumber(e.target.value)}
                min={1}
                max={999}
                placeholder="1"
                className={`mt-1.5 font-mono tabular-nums ${INPUT_BASE}`}
              />
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-input bg-destructive/12 px-3.5 py-2.5 text-xs font-medium text-destructive">
              {errorMsg}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className={BTN_SECONDARY}
            >
              Cancel
            </button>
            <button type="submit" disabled={busy} className={BTN_PRIMARY}>
              {busy && <Spinner />}
              {busy ? "Linking..." : "Link PC"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
