/** The append-only transcript log: replay on read, diff against the disk
 * baseline on write, and the per-session flush chains that keep it truthful. */

import { invoke } from "@tauri-apps/api/core";
import { notifySessionMessagesChanged } from "./window-sync";
import type { SessionRepository } from "./user-data-schema";
import { emit, setSaveFailed } from "./user-data-state";
import {
  agentFor,
  profileForSession,
  MESSAGES_FILE,
  sessions,
  writeSessionMeta,
} from "./session-index";

/** Latest replayed transcripts for reads, plus what actually landed on
 * disk, so a flush only appends the events the disk is missing. */
const messageCache = new Map<string, SessionRepository>();
const persistedMessages = new Map<string, SessionRepository>();
/** Streaming growth (update-only diffs) coalesces on a trailing timer;
 * new messages and branch switches flush immediately. */
const UPDATE_FLUSH_MS = 500;
const flushTimers = new Map<string, ReturnType<typeof setTimeout>>();
const flushChains = new Map<string, Promise<boolean>>();

/** One line of a session transcript: the append-only log format agent CLIs
 * use for session history. `head` marks branch switches explicitly. */
type MessageLogEntry = {
  op: "append" | "update" | "head" | "delete";
  item?: SessionRepository["messages"][number];
  id?: string | null;
};

type StoredMessage = SessionRepository["messages"][number];

/** A File cannot round-trip through JSON: it lands as `{}`, which reads back
 * as a truthy non-Blob and makes the preview call createObjectURL on it. The
 * attachment's content already carries the data URL, so transcripts keep no
 * file reference, in either direction. A missing status (hand-edited or older
 * transcripts) is filled with `complete`: the attachment tile reads
 * status.type unconditionally, and an absent one would crash the render. */
const normalizeStoredAttachments = (item: StoredMessage): StoredMessage => {
  const attachments = (item.message as { attachments?: unknown }).attachments;
  if (!Array.isArray(attachments)) return item;
  let changed = false;
  const cleaned = attachments.map((attachment: unknown) => {
    if (typeof attachment !== "object" || attachment === null)
      return attachment;
    let next = attachment as Record<string, unknown>;
    if ("file" in next) {
      const { file: _file, ...rest } = next;
      next = rest;
      changed = true;
    }
    const status = next["status"] as { type?: unknown } | undefined;
    if (!status || typeof status.type !== "string") {
      next = { ...next, status: { type: "complete" } };
      changed = true;
    }
    return next;
  });
  if (!changed) return item;
  return { ...item, message: { ...item.message, attachments: cleaned } };
};

/** Old checkpoints stored the label in the message text. Normalize them on
 * read so cards and model history never show it again; the stored line can
 * stay as it was written. */
const LEGACY_CHECKPOINT_PREFIX = "Earlier conversation summary (compacted):";

/** Exported so the runtime's checkpoint reader strips the label identically. */
export const stripLegacyCheckpointPrefix = (text: string): string =>
  text.startsWith(LEGACY_CHECKPOINT_PREFIX)
    ? text.slice(LEGACY_CHECKPOINT_PREFIX.length).trimStart()
    : text;

const normalizeCheckpoint = (item: StoredMessage): StoredMessage => {
  const message = item.message as {
    metadata?: { custom?: Record<string, unknown> };
    content?: unknown;
  };
  const custom = message.metadata?.custom;
  if (!custom || custom.compacted !== true) return item;
  if (typeof custom.summary === "string") return item;
  if (!Array.isArray(message.content)) return item;

  let summary: string | undefined;
  const content = message.content.map((part: unknown) => {
    if (summary !== undefined) return part;
    if (typeof part !== "object" || part === null) return part;
    const text = (part as { type?: unknown; text?: unknown }).text;
    if (
      (part as { type?: unknown }).type !== "text" ||
      typeof text !== "string"
    )
      return part;
    summary = stripLegacyCheckpointPrefix(text);
    return { ...part, text: summary };
  });
  if (summary === undefined) return item;
  return {
    ...item,
    message: {
      ...message,
      content,
      metadata: {
        ...message.metadata,
        custom: { ...custom, summary },
      },
    },
  };
};

const replayMessageLog = (raw: string): SessionRepository => {
  const messages: SessionRepository["messages"] = [];
  const index = new Map<string, number>();
  const deleted = new Set<string>();
  let headId: string | null | undefined;
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    let entry: MessageLogEntry;
    try {
      entry = JSON.parse(line) as MessageLogEntry;
    } catch {
      continue; // torn tail from a crash mid-write; earlier lines stand
    }
    if (entry.op === "delete") {
      if (typeof entry.id !== "string") continue;
      const id = entry.id;
      deleted.add(id);
      const at = index.get(id);
      if (at !== undefined) {
        messages.splice(at, 1);
        index.delete(id);
        for (let i = at; i < messages.length; i++) {
          index.set(String(messages[i].message.id), i);
        }
      }
      if (headId === id) headId = undefined;
      continue;
    }
    if (entry.op === "head") {
      headId = entry.id ?? null;
      continue;
    }
    const item = entry.item;
    const id = item?.message?.id;
    if (!item || typeof id !== "string") continue;
    const stored = normalizeCheckpoint(normalizeStoredAttachments(item));
    const at = index.get(id);
    if (entry.op === "append") {
      // A new append after a delete re-adds the id (message restore/undo).
      const restoredAfterDelete = deleted.delete(id);
      if (at === undefined) {
        let insertAt = messages.length;
        if (restoredAfterDelete) {
          // Put a restored message back before its surviving children (or
          // after its parent) so reload keeps its sibling order.
          const childAt = messages.findIndex((m) => m.parentId === id);
          if (childAt >= 0) insertAt = childAt;
          else if (item.parentId != null) {
            const parentAt = messages.findIndex(
              (m) => String(m.message.id) === item.parentId,
            );
            if (parentAt >= 0) insertAt = parentAt + 1;
          }
        }
        messages.splice(insertAt, 0, stored);
        for (let i = insertAt; i < messages.length; i++) {
          index.set(String(messages[i].message.id), i);
        }
      } else {
        messages[at] = stored;
      }
      headId = id;
    } else if (at !== undefined) {
      // Never let an update alone resurrect a deleted or unknown message.
      messages[at] = stored;
    }
  }
  if (headId != null && deleted.has(headId)) headId = undefined;
  return {
    ...(headId !== undefined ? { headId } : {}),
    messages: deleted.size
      ? messages.filter((item) => !deleted.has(String(item.message.id)))
      : messages,
  };
};

const loadFromDisk = async (
  id: string,
  allowCompact: boolean,
): Promise<SessionRepository | null> => {
  const raw = await invoke<string | null>("load_session_file", {
    agent: agentFor(id),
    profile: profileForSession(id),
    session: id,
    name: MESSAGES_FILE,
  });
  if (!raw) return null;
  // A concurrent local write filled the cache while this read was in flight;
  // that newer state wins and must not be compacted over from stale bytes.
  const concurrent = messageCache.get(id);
  if (concurrent) return concurrent;
  const repository = replayMessageLog(raw);
  messageCache.set(id, repository);
  persistedMessages.set(id, repository);
  // Compact a log bloated by superseded streaming updates: rewrite the
  // settled state once, as plain append lines plus the head marker, and only
  // if the file on disk still holds the exact bytes we replayed.
  const lineCount = raw.split("\n").filter((line) => line.trim()).length;
  if (allowCompact && lineCount > repository.messages.length * 3 + 20) {
    const contents =
      repository.messages
        .map((item) => JSON.stringify({ op: "append", item }))
        .join("\n") +
      (repository.headId !== undefined
        ? `\n${JSON.stringify({ op: "head", id: repository.headId ?? null })}`
        : "") +
      "\n";
    let replaced = false;
    try {
      replaced =
        (await invoke<boolean>("replace_session_file_if_unchanged", {
          agent: agentFor(id),
          profile: profileForSession(id),
          session: id,
          name: MESSAGES_FILE,
          expected: raw,
          contents,
        })) === true;
    } catch (e) {
      console.error("compact messages.jsonl failed", e);
      setSaveFailed(true);
    }
    if (replaced) return messageCache.get(id) ?? repository;
    // CAS lost to a concurrent writer (or failed): the disk baseline we just
    // cached is stale. Reload once from disk without compacting again, unless
    // a local write replaced our cache entry meanwhile.
    if (messageCache.get(id) === repository) {
      messageCache.delete(id);
      if (persistedMessages.get(id) === repository)
        persistedMessages.delete(id);
      return loadFromDisk(id, false);
    }
  }
  return messageCache.get(id) ?? repository;
};

export const readSessionMessages = async (
  id: string,
  options?: { compact?: boolean },
): Promise<SessionRepository | null> => {
  const cached = messageCache.get(id);
  if (cached) return cached;
  return loadFromDisk(id, options?.compact ?? true);
};

/** Events the disk is missing; `settled` marks new messages or branch
 * switches, which flush immediately instead of coalescing. */
const diffLog = (
  previous: SessionRepository,
  next: SessionRepository,
): { lines: string[]; settled: boolean } => {
  const before = new Map(
    previous.messages.map((item) => [item.message.id, item]),
  );
  const lines: string[] = [];
  let settled = false;
  let lastAppend: string | undefined;
  for (const item of next.messages) {
    const stored = normalizeStoredAttachments(item);
    const old = before.get(stored.message.id);
    if (!old) {
      lines.push(JSON.stringify({ op: "append", item: stored }));
      settled = true;
      lastAppend = stored.message.id as string;
    } else if (
      JSON.stringify(normalizeStoredAttachments(old)) !== JSON.stringify(stored)
    )
      lines.push(JSON.stringify({ op: "update", item: stored }));
  }
  const after = new Set(next.messages.map((item) => String(item.message.id)));
  for (const item of previous.messages) {
    if (after.has(String(item.message.id))) continue;
    lines.push(JSON.stringify({ op: "delete", id: item.message.id }));
    settled = true;
  }
  // An append already carries the head; only branch switches need a marker.
  if (
    (next.headId ?? null) !== (previous.headId ?? null) &&
    next.headId !== lastAppend
  ) {
    lines.push(JSON.stringify({ op: "head", id: next.headId ?? null }));
    settled = true;
  }
  return { lines, settled };
};

const clearFlushTimer = (id: string) => {
  const timer = flushTimers.get(id);
  if (timer) clearTimeout(timer);
  flushTimers.delete(id);
};

/** One flush at a time per session, in arrival order. Resolves with whether
 * the flush landed on disk (or had nothing to write). */
const queueFlush = (id: string): Promise<boolean> => {
  const prev = flushChains.get(id) ?? Promise.resolve(true);
  const next = prev.then(() => flush(id));
  flushChains.set(
    id,
    next.catch(() => false),
  );
  return next;
};

const scheduleFlush = (id: string) => {
  if (flushTimers.has(id)) return;
  flushTimers.set(
    id,
    setTimeout(() => {
      flushTimers.delete(id);
      void queueFlush(id).catch(() => {});
    }, UPDATE_FLUSH_MS),
  );
};

const flush = async (id: string): Promise<boolean> => {
  const repository = messageCache.get(id);
  if (!repository) return true;
  const previous = persistedMessages.get(id) ?? { messages: [] };
  const { lines } = diffLog(previous, repository);
  if (!lines.length) return true;
  try {
    await invoke("append_session_file", {
      agent: agentFor(id),
      profile: profileForSession(id),
      session: id,
      name: MESSAGES_FILE,
      contents: `${lines.join("\n")}\n`,
    });
    setSaveFailed(false);
  } catch (e) {
    // Keep the disk baseline truthful: the next flush retries the missing
    // events against what actually landed.
    console.error("append messages.jsonl failed", e);
    setSaveFailed(true);
    return false;
  }
  persistedMessages.set(id, repository);
  notifySessionMessagesChanged(id);
  const meta = sessions.get(id);
  // The transcript already landed: a failed updatedAt bump must not mark the
  // flush failed, which would retry and duplicate the append.
  if (meta)
    await writeSessionMeta({ ...meta, updatedAt: Date.now() }).catch(() => {});
  else emit();
  return true;
};

/** Flush every cached transcript now, cancelling coalescing timers, and
 * reject if any append failed so an export never ships stale transcripts. */
export const flushSessionLogs = async (): Promise<void> => {
  const ids = [...messageCache.keys()];
  for (const id of ids) clearFlushTimer(id);
  const results = await Promise.all(ids.map((id) => queueFlush(id)));
  if (results.some((ok) => !ok))
    throw new Error("failed to flush session messages before export");
};

/** Diff against what landed on disk and append only the missing events.
 * Settled messages flush now; streaming growth coalesces briefly. */
export const writeSessionMessages = async (
  id: string,
  repository: SessionRepository,
): Promise<void> => {
  // Baseline is what landed on disk, never the latest in-memory state, so
  // a failed flush is retried in full on the next write.
  let previous = persistedMessages.get(id);
  if (!previous) {
    const raw = await invoke<string | null>("load_session_file", {
      agent: agentFor(id),
      profile: profileForSession(id),
      session: id,
      name: MESSAGES_FILE,
    });
    // Another flush may have advanced the baseline while we read; keep it.
    previous =
      persistedMessages.get(id) ??
      (raw ? replayMessageLog(raw) : { messages: [] });
    persistedMessages.set(id, previous);
  }
  messageCache.set(id, repository);
  const { lines, settled } = diffLog(previous, repository);
  if (!lines.length) return;
  if (settled) {
    clearFlushTimer(id);
    const ok = await queueFlush(id);
    if (!ok) throw new Error(`failed to persist messages for session ${id}`);
  } else {
    scheduleFlush(id);
  }
};

/** Drop one session's cached transcript and disk baseline so its next read or
 * write starts from disk. Pending flushes and timers are left untouched; only
 * call while this window is not running a write on the session. */
export const invalidateSessionLogCache = (id: string): void => {
  messageCache.delete(id);
  persistedMessages.delete(id);
};

/** Drop one session's log state: its caches, coalescing timer and chain. */
export const forgetSessionLog = (id: string) => {
  clearFlushTimer(id);
  messageCache.delete(id);
  persistedMessages.delete(id);
  flushChains.delete(id);
};

/** A fresh document load drops every replayed transcript and pending flush. */
export const resetSessionLogs = () => {
  messageCache.clear();
  persistedMessages.clear();
  flushChains.clear();
  for (const id of [...flushTimers.keys()]) clearFlushTimer(id);
};

export const removeSessionMessages = async (id: string): Promise<void> => {
  forgetSessionLog(id);
  try {
    await invoke("remove_session_file", {
      agent: agentFor(id),
      profile: profileForSession(id),
      session: id,
      name: MESSAGES_FILE,
    });
    setSaveFailed(false);
  } catch (e) {
    console.error("remove messages.jsonl failed", e);
    setSaveFailed(true);
  }
};
