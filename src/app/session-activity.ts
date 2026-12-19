/** Cross-window session activity: which sessions are running a chat or waiting
 * on a question, so every window's sidebar shows the same indicators — not just
 * the focused session. Each window publishes its active session's activity into
 * a shared map (its own entry locally, other windows' via broadcast) that the
 * sidebar reads. */

import { emit, listen } from "@tauri-apps/api/event";

const EVENT = "katcpt:session-activity";
const source =
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);

export type SessionActivity = { running: boolean; waiting: boolean };
const IDLE: SessionActivity = { running: false, waiting: false };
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

const set = (sessionId: string, running: boolean, waiting: boolean) => {
  if (!running && !waiting) activity.delete(sessionId);
  else activity.set(sessionId, { running, waiting });
  emitLocal();
};

/** Publish this window's active session activity, locally and to the others. */
export const publishActivity = (
  sessionId: string,
  running: boolean,
  waiting: boolean,
) => {
  set(sessionId, running, waiting);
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
  set(payload.sessionId, payload.running, payload.waiting);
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
