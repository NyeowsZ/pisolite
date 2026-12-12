"use client";

import { useEffect, type ReactNode } from "react";
import {
  ArrowPathIcon,
  CheckCircleIcon,
  ExclamationTriangleIcon,
  InformationCircleIcon,
  XCircleIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import type { PcStatus } from "@pisolite/shared";

export const BTN_PRIMARY =
  "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-input bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-sm transition-all hover:bg-primary-hover active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 cursor-pointer";

export const BTN_SECONDARY =
  "inline-flex min-h-[40px] items-center justify-center gap-2 rounded-input border border-border bg-surface px-3.5 py-2 text-sm font-medium text-foreground shadow-sm transition-all hover:bg-muted active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 cursor-pointer";

export const BTN_GHOST =
  "inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-input px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 cursor-pointer";

export const BTN_DESTRUCTIVE =
  "inline-flex min-h-[40px] items-center justify-center gap-2 rounded-input bg-destructive px-4 py-2 text-sm font-semibold text-destructive-foreground shadow-sm transition-all hover:opacity-90 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 cursor-pointer";

export const BTN_DESTRUCTIVE_SUBTLE =
  "inline-flex min-h-[40px] items-center justify-center gap-2 rounded-input bg-destructive/12 px-3.5 py-2 text-sm font-medium text-destructive transition-all hover:bg-destructive/20 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 cursor-pointer";

export const INPUT_BASE =
  "w-full rounded-input border border-border bg-surface-elevated px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/60 shadow-sm transition-colors focus:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

export function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return <ArrowPathIcon className={`${className} animate-spin`} aria-hidden="true" />;
}

export function pcStatusLabel(status: PcStatus): string {
  switch (status) {
    case "in_use":
      return "In Use";
    case "paused":
      return "Paused";
    case "offline_unlocked":
      return "Offline Unlocked";
    case "maintenance":
      return "Maintenance";
    case "offline":
      return "Offline";
    case "locked":
    default:
      return "Locked";
  }
}

export function pcStatusTone(
  status: PcStatus,
  isLowTime = false,
): "success" | "warning" | "info" | "destructive" | "muted" {
  if (isLowTime && status === "in_use") return "destructive";
  switch (status) {
    case "in_use":
      return "success";
    case "paused":
    case "offline_unlocked":
      return "warning";
    case "maintenance":
      return "info";
    case "offline":
      return "destructive";
    case "locked":
    default:
      return "muted";
  }
}

export type BadgeTone =
  | "primary"
  | "success"
  | "warning"
  | "destructive"
  | "info"
  | "muted";

export function BadgePill({
  tone = "muted",
  children,
  className = "",
}: {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
}) {
  const toneClasses: Record<BadgeTone, string> = {
    primary: "bg-primary/12 text-primary",
    success: "bg-success/15 text-success",
    warning: "bg-warning/15 text-warning",
    destructive: "bg-destructive/15 text-destructive",
    info: "bg-info/15 text-info",
    muted: "bg-muted text-muted-foreground",
  };

  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${toneClasses[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function PcStatusPill({
  status,
  isLowTime = false,
}: {
  status: PcStatus;
  isLowTime?: boolean;
}) {
  return (
    <BadgePill tone={pcStatusTone(status, isLowTime)}>
      {isLowTime && status === "in_use" ? "Low Time" : pcStatusLabel(status)}
    </BadgePill>
  );
}

export function Modal({
  open,
  onClose,
  title,
  description,
  maxWidth = "max-w-md",
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  maxWidth?: string;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        className={`relative z-10 w-full ${maxWidth} max-h-[90vh] overflow-y-auto rounded-card border border-border bg-surface-elevated p-6 shadow-2xl animate-scale-in`}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="modal-title"
              className="text-lg font-semibold tracking-tight text-foreground"
            >
              {title}
            </h2>
            {description && (
              <p className="mt-1 text-sm text-muted-foreground">{description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-input p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
          >
            <XMarkIcon className="h-5 w-5" />
          </button>
        </div>
        <div className="mt-5">{children}</div>
      </div>
    </div>
  );
}

export function SlideOver({
  open,
  onClose,
  title,
  subtitle,
  headerExtra,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  headerExtra?: ReactNode;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-xs animate-fade-in"
      role="dialog"
      aria-modal="true"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <aside className="relative z-10 flex h-full w-full max-w-lg flex-col border-l border-border bg-surface-elevated shadow-2xl animate-slide-in-right">
        <div className="flex items-start justify-between gap-3 border-b border-border px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate font-mono text-xl font-bold tracking-tight tabular-nums text-foreground">
                {title}
              </h2>
              {headerExtra}
            </div>
            {subtitle && (
              <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="rounded-input p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
          >
            <XMarkIcon className="h-5 w-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
      </aside>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  destructive = false,
  busy = false,
  onConfirm,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} description={description}>
      {children && <div className="mb-4">{children}</div>}
      <div className="flex items-center justify-end gap-2.5 pt-2">
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          className={BTN_SECONDARY}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy}
          className={destructive ? BTN_DESTRUCTIVE : BTN_PRIMARY}
        >
          {busy && <Spinner />}
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

export interface ToastItem {
  id: string;
  tone: "success" | "warning" | "error" | "info";
  title: string;
  detail?: string;
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-full max-w-sm flex-col gap-2"
      aria-live="polite"
    >
      {toasts.map((toast) => {
        const iconMap = {
          success: <CheckCircleIcon className="h-5 w-5 shrink-0 text-success" />,
          warning: (
            <ExclamationTriangleIcon className="h-5 w-5 shrink-0 text-warning" />
          ),
          error: <XCircleIcon className="h-5 w-5 shrink-0 text-destructive" />,
          info: <InformationCircleIcon className="h-5 w-5 shrink-0 text-info" />,
        };

        return (
          <div
            key={toast.id}
            className="pointer-events-auto flex items-start gap-3 rounded-card border border-border bg-surface-elevated p-3.5 shadow-lg animate-scale-in"
          >
            {iconMap[toast.tone]}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-foreground">{toast.title}</p>
              {toast.detail && (
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {toast.detail}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Dismiss notification"
              className="rounded-input p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
            >
              <XMarkIcon className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-card border border-border bg-surface px-6 py-12 text-center shadow-sm">
      <div className="flex h-12 w-12 items-center justify-center rounded-card bg-muted text-muted-foreground">
        {icon}
      </div>
      <h3 className="mt-4 text-base font-semibold text-foreground">{title}</h3>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
