import { useSyncExternalStore } from "react";

let ownerMenuOpen = false;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) {
    listener();
  }
}

export function openOwnerMenu(): void {
  if (ownerMenuOpen) return;
  ownerMenuOpen = true;
  notify();
}

export function closeOwnerMenu(): void {
  if (!ownerMenuOpen) return;
  ownerMenuOpen = false;
  notify();
}

export function useOwnerMenuOpen(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => ownerMenuOpen,
    () => false,
  );
}
