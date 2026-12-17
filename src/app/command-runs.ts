/** Per-session command runs: one active command per session, independent of
 * which session the window displays. The registry is plain module state so a
 * compaction keeps going across a session switch and the sidebar can show its
 * working indicator; entries also hold drafts queued while a command runs. */

import type { AssistantClient, CreateAttachment } from "@assistant-ui/react";
import { useCallback, useSyncExternalStore } from "react";
import type { CommandRun } from "./command-run";

/** A send queued while a command runs: the draft text plus its settled
 *  attachments, so the flush sends exactly what the person wrote. */
export type PendingDraft = {
  text: string;
  attachments: CreateAttachment[];
};

export type CommandRunEntry = {
  controller?: AbortController;
  run: CommandRun | null;
  pending: PendingDraft[];
};

const entries = new Map<string, CommandRunEntry>();
const listeners = new Map<string, Set<() => void>>();

const emit = (sessionId: string) => {
  const set = listeners.get(sessionId);
  if (!set) return;
  for (const callback of [...set]) callback();
};

const setEntry = (sessionId: string, entry: CommandRunEntry | undefined) => {
  if (entry) entries.set(sessionId, entry);
  else entries.delete(sessionId);
  emit(sessionId);
};

export const subscribeCommandRun = (
  sessionId: string | undefined,
  callback: () => void,
): (() => void) => {
  if (!sessionId) return () => {};
  let set = listeners.get(sessionId);
  if (!set) {
    set = new Set();
    listeners.set(sessionId, set);
  }
  set.add(callback);
  return () => {
    set.delete(callback);
    if (set.size === 0) listeners.delete(sessionId);
  };
};

export const getCommandRunEntry = (
  sessionId: string | undefined,
): CommandRunEntry | undefined =>
  sessionId ? entries.get(sessionId) : undefined;

export const hasActiveCommandRun = (sessionId: string | undefined): boolean =>
  getCommandRunEntry(sessionId)?.run?.phase === "running";

export const useCommandRun = (sessionId: string | undefined) =>
  useSyncExternalStore(
    useCallback(
      (callback: () => void) => subscribeCommandRun(sessionId, callback),
      [sessionId],
    ),
    () => getCommandRunEntry(sessionId),
    () => getCommandRunEntry(sessionId),
  );

export const useCommandRunActive = (sessionId: string | undefined): boolean =>
  useSyncExternalStore(
    useCallback(
      (callback: () => void) => subscribeCommandRun(sessionId, callback),
      [sessionId],
    ),
    () => hasActiveCommandRun(sessionId),
    () => hasActiveCommandRun(sessionId),
  );

export const beginCommandRun = (
  sessionId: string,
  name: string,
): {
  controller: AbortController;
  settle: (next: CommandRun | null) => void;
} | null => {
  const existing = entries.get(sessionId);
  if (existing?.run?.phase === "running") return null;
  const controller = new AbortController();
  setEntry(sessionId, {
    controller,
    run: { name, phase: "running" },
    pending: existing?.pending ?? [],
  });
  const settle = (next: CommandRun | null) => {
    const current = entries.get(sessionId);
    if (!current || current.controller !== controller) return;
    if (next === null && current.pending.length === 0) {
      setEntry(sessionId, undefined);
      return;
    }
    setEntry(sessionId, { run: next, pending: current.pending });
  };
  return { controller, settle };
};

/** Write a receipt when no command is running. */
export const setCommandRunReceipt = (
  sessionId: string,
  run: CommandRun | null,
) => {
  const existing = entries.get(sessionId);
  if (existing?.run?.phase === "running") return;
  const pending = existing?.pending ?? [];
  if (run === null && pending.length === 0) {
    setEntry(sessionId, undefined);
    return;
  }
  setEntry(sessionId, { run, pending });
};

/** Clear a finished receipt; queued drafts stay for their session. */
export const clearCommandRun = (sessionId: string) => {
  const existing = entries.get(sessionId);
  if (!existing || existing.run?.phase === "running") return;
  setCommandRunReceipt(sessionId, null);
};

/** Explicit user stop for one session's run. */
export const cancelCommandRun = (sessionId: string, message: string) => {
  const existing = entries.get(sessionId);
  const controller = existing?.controller;
  if (!existing || !controller || existing.run?.phase !== "running") return;
  controller.abort();
  setEntry(sessionId, {
    run: {
      name: existing.run.name,
      phase: "notice",
      message,
    },
    pending: existing.pending,
  });
};

export const queueCommandDraft = (sessionId: string, draft: PendingDraft) => {
  const existing = entries.get(sessionId);
  if (!existing) {
    setEntry(sessionId, { run: null, pending: [draft] });
    return;
  }
  setEntry(sessionId, {
    ...existing,
    pending: [...existing.pending, draft],
  });
};

export const takeNextCommandDraft = (
  sessionId: string,
): PendingDraft | undefined => {
  const existing = entries.get(sessionId);
  const next = existing?.pending[0];
  if (!existing || next === undefined) return undefined;
  const pending = existing.pending.slice(1);
  if (pending.length === 0 && !existing.controller && existing.run === null)
    setEntry(sessionId, undefined);
  else setEntry(sessionId, { ...existing, pending });
  return next;
};

export const restoreCommandDraft = (sessionId: string, draft: PendingDraft) => {
  const existing = entries.get(sessionId);
  if (!existing) {
    setEntry(sessionId, { run: null, pending: [draft] });
    return;
  }
  setEntry(sessionId, {
    ...existing,
    pending: [draft, ...existing.pending],
  });
};

export const resetCommandRuns = () => {
  for (const sessionId of [...entries.keys()]) {
    entries.delete(sessionId);
    emit(sessionId);
  }
};

/** The window's assistant client, used by the background auto-compact trigger
 * in runtime.ts to reach the live thread when the session is displayed. */
let commandClient: AssistantClient | undefined;

export const setCommandClient = (client: AssistantClient | undefined) => {
  commandClient = client;
};

export const getCommandClient = (): AssistantClient | undefined =>
  commandClient;
