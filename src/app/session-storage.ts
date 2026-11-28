/** Session persistence: assistant-ui's official storage-backed thread list
 * adapter (createLocalStorageAdapter) speaks JSON strings under fixed keys;
 * this shim maps those keys onto one agent's sessions in the user's YAML
 * document, so conversations stay human-readable and hand-editable. Every
 * document read and write goes through user-data.ts. */

import {
  createLocalStorageAdapter,
  createSimpleTitleAdapter,
  type AsyncStorageLike,
} from "@assistant-ui/core/react";
import type { RemoteThreadListAdapter } from "@assistant-ui/react";
import {
  readSessions,
  readUserData,
  writeSessions,
  type Session,
  type SessionRepository,
} from "./user-data";

const PREFIX = "katcpt:";
const THREADS_KEY = `${PREFIX}threads`;
const MESSAGES_PREFIX = `${PREFIX}messages:`;
const FORMATTED_PREFIX = `${PREFIX}formatted-messages:`;
const PENDING_KEY = `${PREFIX}pending-thread-deletions`;

/** The subset of thread metadata the adapter stores; mirrors its codec. */
type ThreadMetadata = {
  remoteId: string;
  status: "regular" | "archived";
  title?: string;
  externalId?: string;
  custom?: Record<string, unknown>;
  formats?: string[];
};

const toMetadata = (session: Session): ThreadMetadata => ({
  remoteId: session.id,
  status: session.status ?? "regular",
  ...(session.title ? { title: session.title } : {}),
  ...(session.externalId ? { externalId: session.externalId } : {}),
  ...(session.custom ? { custom: session.custom } : {}),
  ...(session.formats?.length ? { formats: session.formats } : {}),
});

/** Metadata writes replace the session list; message trees and creation
 * times survive because the adapter only ever sends metadata here. */
const fromMetadata = (
  list: ThreadMetadata[],
  previous: Session[],
): Session[] => {
  const byId = new Map(previous.map((session) => [session.id, session]));
  return list.map((meta) => {
    const old = byId.get(meta.remoteId);
    return {
      id: meta.remoteId,
      title: meta.title ?? old?.title ?? "",
      createdAt: old?.createdAt ?? Date.now(),
      ...(old?.messages ? { messages: old.messages } : {}),
      ...(old?.formatted ? { formatted: old.formatted } : {}),
      ...(meta.status === "archived" ? { status: "archived" as const } : {}),
      ...(meta.externalId ? { externalId: meta.externalId } : {}),
      ...(meta.custom ? { custom: meta.custom } : {}),
      ...(meta.formats?.length ? { formats: meta.formats } : {}),
    };
  });
};

const parseFormattedKey = (key: string): [string, string] | null => {
  try {
    const parsed: unknown = JSON.parse(key.slice(FORMATTED_PREFIX.length));
    return Array.isArray(parsed) &&
      parsed.length === 2 &&
      parsed.every((part) => typeof part === "string")
      ? (parsed as [string, string])
      : null;
  } catch {
    return null;
  }
};

const createSessionStorage = (agentId: string): AsyncStorageLike => {
  // Crash-recovery bookkeeping for interrupted deletes; never user document
  // state, so it lives only for this process.
  let pending: string | null = null;
  const find = (id: string) => readSessions(agentId).find((s) => s.id === id);
  const patch = (id: string, change: (session: Session) => void) => {
    const sessions = readSessions(agentId);
    const session = sessions.find((s) => s.id === id);
    if (!session) return;
    change(session);
    writeSessions(agentId, sessions);
  };
  return {
    async getItem(key) {
      if (key === PENDING_KEY) return pending;
      if (key === THREADS_KEY)
        return JSON.stringify(readSessions(agentId).map(toMetadata));
      if (key.startsWith(MESSAGES_PREFIX)) {
        const repo = find(key.slice(MESSAGES_PREFIX.length))?.messages;
        return repo ? JSON.stringify(repo) : null;
      }
      if (key.startsWith(FORMATTED_PREFIX)) {
        const parsed = parseFormattedKey(key);
        const entry = parsed && find(parsed[0])?.formatted?.[parsed[1]];
        return entry ? JSON.stringify(entry) : null;
      }
      return null;
    },
    async setItem(key, value) {
      if (key === PENDING_KEY) {
        pending = value;
        return;
      }
      if (key === THREADS_KEY) {
        const list = JSON.parse(value) as ThreadMetadata[];
        writeSessions(agentId, fromMetadata(list, readSessions(agentId)));
        return;
      }
      if (key.startsWith(MESSAGES_PREFIX)) {
        patch(key.slice(MESSAGES_PREFIX.length), (session) => {
          session.messages = JSON.parse(value) as SessionRepository;
        });
        return;
      }
      if (key.startsWith(FORMATTED_PREFIX)) {
        const parsed = parseFormattedKey(key);
        if (parsed)
          patch(parsed[0], (session) => {
            (session.formatted ??= {})[parsed[1]] = JSON.parse(value);
          });
      }
    },
    async removeItem(key) {
      if (key === PENDING_KEY) {
        pending = null;
        return;
      }
      if (key === THREADS_KEY) {
        writeSessions(agentId, []);
        return;
      }
      if (key.startsWith(MESSAGES_PREFIX)) {
        patch(key.slice(MESSAGES_PREFIX.length), (session) => {
          delete session.messages;
        });
        return;
      }
      if (key.startsWith(FORMATTED_PREFIX)) {
        const parsed = parseFormattedKey(key);
        if (parsed)
          patch(parsed[0], (session) => {
            if (session.formatted) delete session.formatted[parsed[1]];
          });
      }
    },
  };
};

/** One adapter per agent: sessions live under their agent, and the storeKey
 * makes the runtime reload the list when the picker switches agents. */
export const createSessionAdapter = (
  agentId: string,
): RemoteThreadListAdapter => ({
  ...createLocalStorageAdapter({
    storage: createSessionStorage(agentId),
    prefix: PREFIX,
    titleGenerator: createSimpleTitleAdapter(),
  }),
  storeKey: `katcpt:${readUserData().activeProfileId}:${agentId}`,
});
