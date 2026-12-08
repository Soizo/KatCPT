/** Session persistence: assistant-ui's official storage-backed thread list
 * adapter (createLocalStorageAdapter) speaks JSON strings under fixed keys;
 * this shim maps those keys onto the session folders in the user's store
 * (`agents/<agent>/sessions/<id>/`), so conversations stay human-readable and
 * hand-editable and one session never rewrites another's file. Every document
 * read and write goes through user-data.ts. */

import {
  createLocalStorageAdapter,
  type AsyncStorageLike,
} from "@assistant-ui/core/react";
import {
  useAui,
  type ExportedMessageRepositoryItem,
  type RemoteThreadListAdapter,
} from "@assistant-ui/react";
import { invoke } from "@tauri-apps/api/core";
import { generateThreadTitle } from "./session-title";
import {
  readSessionFormatted,
  readSessionMeta,
  readSessionMessages,
  readSessions,
  readUserData,
  removeSession,
  removeSessionMessages,
  writeSessionFormatted,
  writeSessionMeta,
  writeSessionMessages,
  type SessionMeta,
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

const toMetadata = (session: SessionMeta): ThreadMetadata => ({
  remoteId: session.id,
  status: session.status ?? "regular",
  ...(session.title ? { title: session.title } : {}),
  ...(session.externalId ? { externalId: session.externalId } : {}),
  ...(session.custom ? { custom: session.custom } : {}),
  ...(session.formats?.length ? { formats: session.formats } : {}),
});

/** Canonical projection so reconciliation can skip unchanged sidecars
 * regardless of key order in the stored JSON. */
const metaKey = (m: SessionMeta) =>
  JSON.stringify([
    m.id,
    m.agentId,
    m.title,
    m.createdAt,
    m.updatedAt ?? null,
    m.status ?? "regular",
    m.externalId ?? null,
    m.custom ?? null,
    m.formats ?? null,
  ]);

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
  const own = () => readSessions(agentId);
  // Sessions this adapter has seen. A list write only deletes ids that were
  // in this set and are now gone, so a stale window cannot wipe a session
  // another window just created.
  let known: Set<string> | null = null;
  return {
    async getItem(key) {
      // Crash-recovery bookkeeping for interrupted deletes: persisted so it
      // survives restarts, but never user document state.
      if (key === PENDING_KEY)
        return invoke<string | null>("load_pending_deletions");
      if (key === THREADS_KEY) {
        const list = own();
        known = new Set(list.map((session) => session.id));
        return JSON.stringify(list.map(toMetadata));
      }
      if (key.startsWith(MESSAGES_PREFIX)) {
        const repo = await readSessionMessages(
          key.slice(MESSAGES_PREFIX.length),
        );
        return repo ? JSON.stringify(repo) : null;
      }
      if (key.startsWith(FORMATTED_PREFIX)) {
        const parsed = parseFormattedKey(key);
        if (!parsed) return null;
        const entry = (await readSessionFormatted(parsed[0]))?.[parsed[1]];
        return entry ? JSON.stringify(entry) : null;
      }
      return null;
    },
    async setItem(key, value) {
      if (key === PENDING_KEY) {
        await invoke("save_pending_deletions", { contents: value });
        return;
      }
      if (key === THREADS_KEY) {
        // Metadata writes reconcile the agent's folder set: new ids get a
        // folder, dropped ids lose theirs, message files stay untouched.
        const list = JSON.parse(value) as ThreadMetadata[];
        const keep = new Set(list.map((meta) => meta.remoteId));
        for (const old of own())
          if (!keep.has(old.id) && known?.has(old.id))
            await removeSession(old.id);
        for (const meta of list) {
          const old = readSessionMeta(meta.remoteId);
          const next: SessionMeta = {
            id: meta.remoteId,
            agentId,
            title: meta.title ?? old?.title ?? "",
            createdAt: old?.createdAt ?? Date.now(),
            ...(old?.updatedAt ? { updatedAt: old.updatedAt } : {}),
            ...(meta.status === "archived"
              ? { status: "archived" as const }
              : {}),
            ...(meta.externalId ? { externalId: meta.externalId } : {}),
            ...(meta.custom ? { custom: meta.custom } : {}),
            ...(meta.formats?.length ? { formats: meta.formats } : {}),
            // Runtime flags: a rename or auto-title must not drop them.
            ...(old?.model ? { model: old.model } : {}),
          };
          // One rename touches one sidecar, not every session's.
          if (old && metaKey(old) === metaKey(next)) continue;
          await writeSessionMeta(next);
        }
        known = keep;
        return;
      }
      if (key.startsWith(MESSAGES_PREFIX)) {
        await writeSessionMessages(
          key.slice(MESSAGES_PREFIX.length),
          JSON.parse(value) as SessionRepository,
        );
        return;
      }
      if (key.startsWith(FORMATTED_PREFIX)) {
        const parsed = parseFormattedKey(key);
        if (parsed) {
          const all = (await readSessionFormatted(parsed[0])) ?? {};
          all[parsed[1]] = JSON.parse(value);
          await writeSessionFormatted(parsed[0], all);
        }
      }
    },
    async removeItem(key) {
      if (key === PENDING_KEY) {
        await invoke("remove_pending_deletions");
        return;
      }
      if (key === THREADS_KEY) {
        // The stock adapter never removes the list wholesale. With several
        // windows open, treating this as "delete every session" would wipe
        // work from another window, so only forget what this adapter saw.
        known = null;
        return;
      }
      if (key.startsWith(MESSAGES_PREFIX)) {
        await removeSessionMessages(key.slice(MESSAGES_PREFIX.length));
        return;
      }
      if (key.startsWith(FORMATTED_PREFIX)) {
        const parsed = parseFormattedKey(key);
        if (parsed) {
          const all = await readSessionFormatted(parsed[0]);
          if (all && parsed[1] in all) {
            delete all[parsed[1]];
            await writeSessionFormatted(parsed[0], all);
          }
        }
      }
    },
  };
};

/** Removes messages from a stored repository and relinks their children to the
 * nearest surviving ancestor, so no branch is left pointing at a tombstone. */
const withoutMessages = (
  repo: SessionRepository,
  deleted: ReadonlySet<string>,
): SessionRepository => {
  const parents = new Map(
    repo.messages.map((entry) => [String(entry.message.id), entry.parentId]),
  );
  const messages = repo.messages.flatMap((entry) => {
    if (deleted.has(String(entry.message.id))) return [];
    let parentId = entry.parentId;
    const seen = new Set<string>();
    while (parentId !== null && deleted.has(parentId)) {
      if (seen.has(parentId)) {
        parentId = null;
        break;
      }
      seen.add(parentId);
      parentId = parents.get(parentId) ?? null;
    }
    return [{ ...entry, parentId }];
  });
  const headId =
    repo.headId != null && deleted.has(repo.headId) ? undefined : repo.headId;
  return { ...(headId !== undefined ? { headId } : {}), messages };
};

/** One adapter per agent: sessions belong to their agent, and the storeKey
 * makes the runtime reload the list when the picker switches agents. */
export const createSessionAdapter = (
  agentId: string,
): RemoteThreadListAdapter => {
  const storage = createSessionStorage(agentId);
  const base = createLocalStorageAdapter({
    storage,
    prefix: PREFIX,
  });
  const useBaseAdapters = base.unstable_useAdapters;
  if (!useBaseAdapters) return base;

  // The stock history adapter appends and updates, but has no delete, so a
  // deleted message would come back on the next load. Persist the removal in
  // the same repository format the adapter reads.
  const useSessionAdapters = () => {
    const aui = useAui();
    const adapters = useBaseAdapters();
    if (!adapters?.history) return adapters;
    // The adapter is a class instance, so its methods live on the prototype:
    // keep that chain instead of spreading them away.
    const history = Object.create(adapters.history) as typeof adapters.history;
    history.delete = async (
      items: readonly ExportedMessageRepositoryItem[],
    ) => {
      const remoteId = aui.threadListItem.getState().remoteId;
      if (!remoteId || items.length === 0) return;
      const key = `${MESSAGES_PREFIX}${remoteId}`;
      const raw = await storage.getItem(key);
      if (!raw) return;
      const deleted = new Set(items.map((item) => item.message.id));
      await storage.setItem(
        key,
        JSON.stringify(
          withoutMessages(JSON.parse(raw) as SessionRepository, deleted),
        ),
      );
    };
    return { ...adapters, history };
  };

  return {
    ...base,
    unstable_useAdapters: useSessionAdapters,
    // Titles come from the Namer service, not the registry's truncation.
    generateTitle: (remoteId, messages) =>
      generateThreadTitle(remoteId, messages),
    storeKey: `katcpt:${readUserData().activeProfileId}:${agentId}`,
  };
};
