/** Connection state shared by the fetch layer and the composer banner.
 * `online` follows navigator.onLine and the browser's online/offline events;
 * `activity` is set by resilientFetch so a paused or retrying run is visible.
 * Guards keep the module loadable where window/navigator are absent (tests). */

import { useSyncExternalStore } from "react";

export type ConnectionActivity = "idle" | "waiting" | "retrying";

export type ConnectionStatus = {
  online: boolean;
  activity: ConnectionActivity;
};

// An absent navigator means no browser signal to read; assume online.
let online = typeof navigator === "undefined" || navigator.onLine !== false;
let activity: ConnectionActivity = "idle";
// One cached snapshot so useSyncExternalStore sees a stable reference.
let status: ConnectionStatus = { online, activity };
const listeners = new Set<() => void>();

const publish = () => {
  status = { online, activity };
  listeners.forEach((listener) => listener());
};

if (typeof window !== "undefined") {
  const refresh = () => {
    const next = typeof navigator === "undefined" || navigator.onLine !== false;
    if (next === online) return;
    online = next;
    publish();
  };
  window.addEventListener("online", refresh);
  window.addEventListener("offline", refresh);
}

export const subscribeConnection = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const isOnline = (): boolean => online;

export const readConnectionStatus = (): ConnectionStatus => status;

export const setActivity = (next: ConnectionActivity): void => {
  if (next === activity) return;
  activity = next;
  publish();
};

export const useConnectionStatus = (): ConnectionStatus =>
  useSyncExternalStore(
    subscribeConnection,
    () => status,
    () => status,
  );

const abortError = (signal?: AbortSignal | null): Error => {
  if (signal?.reason instanceof Error) return signal.reason;
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  return error;
};

/** Resolves once the connection is back; an abort rejects immediately so a
 * stopped run never waits on the network. Already online resolves at once. */
export const waitForOnline = (signal?: AbortSignal | null): Promise<void> => {
  if (online) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError(signal));
      return;
    }
    const cleanup = () => {
      unsubscribe();
      signal?.removeEventListener("abort", onAbort);
    };
    const unsubscribe = subscribeConnection(() => {
      if (!online) return;
      cleanup();
      resolve();
    });
    const onAbort = () => {
      cleanup();
      reject(abortError(signal));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
};
