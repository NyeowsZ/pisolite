import { useSyncExternalStore } from "react";

let mockPreviewEnabled = false;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) {
    listener();
  }
}

export function setMockPreviewEnabled(enabled: boolean): void {
  if (mockPreviewEnabled === enabled) return;
  mockPreviewEnabled = enabled;
  notify();
}

export function toggleMockPreview(): void {
  setMockPreviewEnabled(!mockPreviewEnabled);
}

export function useMockPreviewEnabled(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => mockPreviewEnabled,
    () => false,
  );
}
