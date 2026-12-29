/** The session index and sidecars: one `sessions/<id>/` folder per session
 * under its agent, scanned at startup and kept in step with every write. */

import { invoke } from "@tauri-apps/api/core";
import { notifySessionMetaChanged } from "./window-sync";
import {
  cleanSelection,
  type ModelSelection,
  type SessionMeta,
} from "./user-data-schema";
import {
  activeProfile,
  emit,
  readUserData,
  setSaveFailed,
} from "./user-data-state";

export const META_FILE = "session.json";
export const MESSAGES_FILE = "messages.jsonl";
export const FORMATTED_FILE = "formatted.json";

/** Session metadata index, scanned from the agent folders at startup and
 * reload. One live map: the log and the migrations share its identity. */
export const sessions = new Map<string, SessionMeta>();
let sessionsLoaded = false;

/** Scan the session folders; a hand-broken folder is skipped, not deleted.
 * Scans into a local map and swaps the live map at the end, so readers never
 * see an empty index mid-scan and a failed `list_sessions` keeps the old one. */
/** Profile ownership of each indexed session, for path lookup even when a
 * background run or another window refers to a session while this window
 * displays a different Profile. */
let sessionProfiles = new Map<string, string>();

export const profileForSession = (id: string | undefined): string =>
  (id ? sessionProfiles.get(id) : undefined) ??
  activeProfile(readUserData()).id;

export const forgetSessionProfile = (id: string): void => {
  sessionProfiles.delete(id);
};

export const loadSessionIndex = async (): Promise<void> => {
  const profiles = readUserData().profiles;
  const found: { profileId: string; agentId: string; id: string }[] = [];
  const seenPairs = new Set<string>();
  for (const profile of profiles) {
    const pairs =
      (await invoke<[string, string][] | null>("list_sessions", {
        profile: profile.id,
      })) ?? [];
    for (const [agentId, id] of pairs) {
      const dedupe = `${profile.id}\0${id}`;
      if (seenPairs.has(dedupe) || nextHasId(found, id)) continue;
      seenPairs.add(dedupe);
      found.push({ profileId: profile.id, agentId, id });
    }
  }
  const next = new Map<string, SessionMeta>();
  const nextOwners = new Map<string, string>();
  for (const { profileId, agentId, id } of found) {
    try {
      const raw = await invoke<string | null>("load_session_file", {
        agent: agentId,
        session: id,
        name: META_FILE,
        profile: profileId,
      });
      if (!raw) continue;
      const meta = JSON.parse(raw) as SessionMeta & {
        search?: unknown;
        noMemory?: unknown;
      };
      if (
        meta?.id === id &&
        meta.agentId === agentId &&
        typeof meta.createdAt === "number"
      ) {
        const hadLegacyNoMemory = Object.prototype.hasOwnProperty.call(
          meta,
          "noMemory",
        );
        const { search: _search, noMemory: _noMemory, ...rest } = meta;
        const cleanMeta: SessionMeta = {
          ...rest,
          title: typeof meta.title === "string" ? meta.title : "",
          model: cleanSelection(meta.model),
        };
        if (hadLegacyNoMemory) {
          try {
            await invoke("save_session_file", {
              agent: agentId,
              session: id,
              name: META_FILE,
              contents: JSON.stringify(cleanMeta),
              profile: profileId,
            });
          } catch {
            // Keep the cleaned in-memory entry usable; a later write retries.
          }
        }
        next.set(id, cleanMeta);
        nextOwners.set(id, profileId);
      }
    } catch {
      // Unreadable or hand-broken folder: skip it and leave it on disk.
    }
  }
  sessions.clear();
  for (const [id, meta] of next) sessions.set(id, meta);
  sessionProfiles = nextOwners;
  sessionsLoaded = true;
};

function nextHasId(found: { id: string }[], id: string): boolean {
  return found.some((entry) => entry.id === id);
}

/** Preferences skips the index; the one place that needs it (removing an
 * agent, which reports the session count) asks for it here. */
export const ensureSessionIndex = async (): Promise<void> => {
  if (!sessionsLoaded) await loadSessionIndex();
};

/** Another window changed a session sidecar. Rescan once for a burst of
 * events; the session list and the open thread both listen to the emit. */
let refreshingSessions: Promise<void> | null = null;
export const refreshSessionIndex = (): Promise<void> => {
  refreshingSessions ??= loadSessionIndex()
    .then(() => emit())
    .finally(() => {
      refreshingSessions = null;
    });
  return refreshingSessions;
};

/** One agent's sessions, newest activity first; the session list reads this
 * and every conversation write lands in its own folder. */
const byRecency = (a: SessionMeta, b: SessionMeta) =>
  (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt);

export const readSessions = (agentId: string): SessionMeta[] =>
  [...sessions.values()]
    .filter(
      (session) =>
        session.agentId === agentId &&
        (sessionProfiles.get(session.id) ??
          activeProfile(readUserData()).id) ===
          activeProfile(readUserData()).id,
    )
    .sort(byRecency);

/** Sessions of one agent within an explicit Profile (used by export and
 * Profile management regardless of which Profile this window displays). */
export const readProfileSessions = (
  profileId: string,
  agentId: string,
): SessionMeta[] =>
  [...sessions.values()]
    .filter(
      (session) =>
        session.agentId === agentId &&
        (sessionProfiles.get(session.id) ?? profileId) === profileId,
    )
    .sort(byRecency);

export const readSessionMeta = (id: string): SessionMeta | undefined =>
  sessions.get(id);

/** Reveal the session's folder (sidecar, transcript, workspace) in the
 * platform's file manager. */
export const revealSessionFolder = async (id: string): Promise<void> => {
  await invoke("reveal_session_folder", {
    agent: agentFor(id),
    session: id,
    profile: profileForSession(id),
  });
};

/** A session folder lives under its agent; an unmaterialized id belongs to
 * the active agent, which is where its first run would put it. */
export const agentFor = (id: string): string =>
  sessions.get(id)?.agentId ?? activeProfile(readUserData()).activeAgentId;

const metaWriteChains = new Map<string, Promise<void>>();

/** Persist the sidecar first and only then publish it to the in-memory index,
 * so a failed save never leaves unpersisted metadata masquerading as saved.
 * Writes for one session are chained to preserve their arrival order. */
export const writeSessionMeta = (meta: SessionMeta): Promise<void> => {
  const prev = metaWriteChains.get(meta.id) ?? Promise.resolve();
  const task = prev.then(async () => {
    const previous = sessions.get(meta.id);
    const profileId = profileForSession(meta.id);
    try {
      await invoke("save_session_file", {
        agent: meta.agentId,
        session: meta.id,
        name: META_FILE,
        contents: JSON.stringify(meta),
        profile: profileId,
      });
    } catch (e) {
      console.error("save session.json failed", e);
      setSaveFailed(true);
      emit();
      throw e;
    }
    sessions.set(meta.id, meta);
    sessionProfiles.set(meta.id, profileId);
    setSaveFailed(false);
    // updatedAt alone changes on every flush; only structure is worth waking
    // the other windows for.
    const structural =
      !previous ||
      previous.title !== meta.title ||
      previous.externalId !== meta.externalId ||
      previous.model?.value !== meta.model?.value ||
      previous.model?.effort !== meta.model?.effort ||
      JSON.stringify(previous.custom ?? null) !==
        JSON.stringify(meta.custom ?? null) ||
      (previous.formats ?? []).join("|") !== (meta.formats ?? []).join("|");
    if (structural) notifySessionMetaChanged();
    emit();
  });
  // Mark the rejection handled on `task` itself: `void writeSessionMeta(...)`
  // fire-and-forget callers must not produce an unhandled rejection, while
  // callers awaiting the returned promise still receive the error.
  metaWriteChains.set(
    meta.id,
    task.catch(() => {}),
  );
  return task;
};

/** Remember the model a run used; a session that has not materialized yet
 * does so here, exactly when its first run starts. */
export const rememberSessionModel = (
  id: string,
  model: ModelSelection,
  agentId?: string,
): Promise<void> => {
  const meta = sessions.get(id);
  const task = writeSessionMeta(
    meta
      ? { ...meta, model }
      : {
          id,
          agentId: agentId ?? activeProfile(readUserData()).activeAgentId,
          title: "",
          createdAt: Date.now(),
          model,
        },
  );
  // `void rememberSessionModel(...)` callers do not handle rejections.
  task.catch(() => {});
  return task;
};

export const readSessionFormatted = async (
  id: string,
): Promise<Record<string, unknown> | null> => {
  const raw = await invoke<string | null>("load_session_file", {
    agent: agentFor(id),
    session: id,
    name: FORMATTED_FILE,
    profile: profileForSession(id),
  });
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
};

export const writeSessionFormatted = async (
  id: string,
  value: Record<string, unknown>,
): Promise<void> => {
  try {
    await invoke("save_session_file", {
      agent: agentFor(id),
      session: id,
      name: FORMATTED_FILE,
      contents: JSON.stringify(value),
      profile: profileForSession(id),
    });
    setSaveFailed(false);
  } catch (e) {
    console.error("save formatted.json failed", e);
    setSaveFailed(true);
  }
};

/** Bytes a delete would take with it; confirmations state the loss. */
export const sessionsSize = (agentId: string, ids: string[]) =>
  invoke<number>("sessions_size", {
    agent: agentId,
    sessions: ids,
    profile: profileForSession(ids[0]),
  });
