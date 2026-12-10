/** Connection state shared by the fetch layer and the composer banner.
 * `online` follows navigator.onLine and the browser's online/offline events;
 * `activity` is set by resilientFetch so a paused or retrying run is visible.
 * WKWebView may never fire those events, so a wait can also ride one shared
 * probe loop that verifies the connection with a real request.
 * Guards keep the module loadable where window/navigator are absent (tests). */

import { useSyncExternalStore } from "react";
import i18n from "./i18n";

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
    // A real online event verifies the waiters now instead of making them
    // wait out the probe interval.
    if (online && probeWaiters.size > 0) {
      stopProbeTimer();
      void probeTick();
    }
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
 * stopped run never waits on the network. Already online resolves at once.
 * With a probe, the flag alone is never trusted: WKWebView can leave
 * navigator.onLine stale, so the shared loop re-runs the probe (usually the
 * request itself) until it answers, bounded and abort-aware. */
export const waitForOnline = (
  signal?: AbortSignal | null,
  probe?: () => Promise<boolean>,
): Promise<void> => {
  if (probe) return waitForProbedConnection(probe, signal);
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

/** One tick every few seconds for at most a couple of minutes: a run pauses
 * for a WiFi toggle but never waits forever. */
const PROBE_INTERVAL_MS = 3_000;
const PROBE_MAX_ROUNDS = 40;

type ProbeWaiter = {
  probe: () => Promise<boolean>;
  rounds: number;
  settle: (error?: unknown) => void;
};

// One loop serves every waiter, so concurrent runs cannot storm the network.
const probeWaiters = new Set<ProbeWaiter>();
let probeTimer: ReturnType<typeof setTimeout> | null = null;
let probeBusy = false;

const stopProbeTimer = () => {
  if (probeTimer !== null) {
    clearTimeout(probeTimer);
    probeTimer = null;
  }
};

/** A real answer means the machine is online even if navigator.onLine never
 * updated; publishing clears the banner's offline state. */
const confirmOnline = () => {
  if (online) return;
  online = true;
  publish();
};

const probeTick = async (): Promise<void> => {
  probeTimer = null;
  if (probeBusy || probeWaiters.size === 0) return;
  probeBusy = true;
  try {
    for (const waiter of [...probeWaiters]) {
      // An abort may have removed the waiter while another probe ran.
      if (!probeWaiters.has(waiter)) continue;
      waiter.rounds++;
      let answered = false;
      try {
        answered = await waiter.probe();
      } catch (error) {
        probeWaiters.delete(waiter);
        waiter.settle(error);
        continue;
      }
      if (answered) {
        probeWaiters.delete(waiter);
        confirmOnline();
        waiter.settle();
      } else if (waiter.rounds >= PROBE_MAX_ROUNDS) {
        probeWaiters.delete(waiter);
        waiter.settle(new Error(i18n.t("connection.lost")));
      }
    }
  } finally {
    probeBusy = false;
  }
  if (probeWaiters.size > 0 && probeTimer === null)
    probeTimer = setTimeout(() => void probeTick(), PROBE_INTERVAL_MS);
};

const waitForProbedConnection = (
  probe: () => Promise<boolean>,
  signal?: AbortSignal | null,
): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError(signal));
      return;
    }
    let settled = false;
    const waiter: ProbeWaiter = {
      probe,
      rounds: 0,
      settle: (error) => {
        if (settled) return;
        settled = true;
        probeWaiters.delete(waiter);
        signal?.removeEventListener("abort", onAbort);
        if (probeWaiters.size === 0) stopProbeTimer();
        if (error) reject(error);
        else resolve();
      },
    };
    const onAbort = () => waiter.settle(abortError(signal));
    signal?.addEventListener("abort", onAbort, { once: true });
    probeWaiters.add(waiter);
    // A stale online flag gets verified at once; while the flag says offline
    // the online event or the interval starts the probing.
    if (probeTimer === null && !probeBusy)
      probeTimer = setTimeout(
        () => void probeTick(),
        online ? 0 : PROBE_INTERVAL_MS,
      );
  });
