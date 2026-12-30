/** Cross-window session activity: which sessions are running a chat or waiting
 * on a question, so every window's sidebar shows the same indicators — not just
 * the focused one. Each window publishes its own entry under its window token
 * (locally and via broadcast); entries from all windows merge per session so an
 * idle window on the same session never clears another window's running state. */

import { emit, listen } from "@tauri-apps/api/event";

const EVENT = "katcpt:session-activity";
const source =
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);

export type SessionActivity = { running: boolean; waiting: boolean };
const IDLE: SessionActivity = { running: false, waiting: false };
/** window token -> (sessionId -> that window's activity) */
const bySource = new Map<string, Map<string, SessionActivity>>();
/** Merged activity per session; objects stay referentially stable while equal. */
const activity = new Map<string, SessionActivity>();
const listeners = new Set<() => void>();
const emitLocal = () => {
  for (const listener of listeners) listener();
};

export const subscribeActivity = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** A stable snapshot (the map entry or the shared IDLE constant) so
 * useSyncExternalStore does not loop. */
export const getActivity = (sessionId: string | undefined): SessionActivity =>
  (sessionId ? activity.get(sessionId) : undefined) ?? IDLE;

const applyEntry = (
  owner: string,
  sessionId: string,
  running: boolean,
  waiting: boolean,
): boolean => {
  let map = bySource.get(owner);
  const prev = map?.get(sessionId);
  if (prev?.running === running && prev.waiting === waiting) return false;
  if (!running && !waiting) {
    map?.delete(sessionId);
    return true;
  }
  if (!map) {
    map = new Map();
    bySource.set(owner, map);
  }
  map.set(sessionId, { running, waiting });
  return true;
};

const recompute = (sessionId: string) => {
  let running = false;
  let waiting = false;
  for (const [owner, map] of bySource) {
    const entry = map.get(sessionId);
    if (entry) {
      running = running || entry.running;
      waiting = waiting || entry.waiting;
    }
    if (map.size === 0) bySource.delete(owner);
  }
  const prev = activity.get(sessionId);
  if (!running && !waiting) {
    if (prev) {
      activity.delete(sessionId);
      emitLocal();
    }
    return;
  }
  if (prev && prev.running === running && prev.waiting === waiting) return;
  activity.set(sessionId, { running, waiting });
  emitLocal();
};

/** Publish this window's active session activity, locally and to the others. */
export const publishActivity = (
  sessionId: string,
  running: boolean,
  waiting: boolean,
) => {
  if (!sessionId) return;
  const changed = applyEntry(source, sessionId, running, waiting);
  recompute(sessionId);
  if (changed)
    void emit(EVENT, { source, sessionId, running, waiting }).catch(() => {});
};

void listen<{
  source: string;
  sessionId: string;
  running: boolean;
  waiting: boolean;
}>(EVENT, (event) => {
  const payload = event.payload;
  if (!payload || payload.source === source || !payload.sessionId) return;
  applyEntry(
    payload.source,
    payload.sessionId,
    payload.running,
    payload.waiting,
  );
  recompute(payload.sessionId);
}).catch(() => {});

/** Whether the open thread has a question tool-call still awaiting an answer.
 * Derived from messages so a mirror window sees it too. */
export const threadWaitingForAnswer = (messages: readonly unknown[]): boolean =>
  Array.isArray(messages) &&
  messages.some((message) => {
    const content = (message as { content?: unknown }).content;
    if (!Array.isArray(content)) return false;
    return content.some(
      (part) =>
        (part as { type?: unknown }).type === "tool-call" &&
        (part as { toolName?: unknown }).toolName === "question" &&
        (part as { result?: unknown }).result === undefined,
    );
  });
