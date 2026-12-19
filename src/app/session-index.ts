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

/** Scan the session folders; a hand-broken folder is skipped, not deleted. */
export const loadSessionIndex = async (): Promise<void> => {
  sessions.clear();
  const pairs =
    (await invoke<[string, string][] | null>("list_sessions")) ?? [];
  for (const [agentId, id] of pairs) {
    const raw = await invoke<string | null>("load_session_file", {
      agent: agentId,
      session: id,
      name: META_FILE,
    });
    if (!raw) continue;
    try {
      const meta = JSON.parse(raw) as SessionMeta & { search?: unknown };
      if (
        meta?.id === id &&
        meta.agentId === agentId &&
        typeof meta.createdAt === "number"
      ) {
        // The session-level search flag predates per-agent tools; drop it.
        const { search: _search, ...rest } = meta;
        sessions.set(id, {
          ...rest,
          title: typeof meta.title === "string" ? meta.title : "",
          model: cleanSelection(meta.model),
        });
      }
    } catch {
      // Leave the folder untouched so the user can fix it.
    }
  }
  sessionsLoaded = true;
};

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
export const readSessions = (agentId: string): SessionMeta[] =>
  [...sessions.values()]
    .filter((session) => session.agentId === agentId)
    .sort(
      (a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt),
    );

export const readSessionMeta = (id: string): SessionMeta | undefined =>
  sessions.get(id);

/** Reveal the session's folder (sidecar, transcript, workspace) in the
 * platform's file manager. */
export const revealSessionFolder = async (id: string): Promise<void> => {
  await invoke("reveal_session_folder", { agent: agentFor(id), session: id });
};

/** A session folder lives under its agent; an unmaterialized id belongs to
 * the active agent, which is where its first run would put it. */
export const agentFor = (id: string): string =>
  sessions.get(id)?.agentId ?? activeProfile(readUserData()).activeAgentId;

export const writeSessionMeta = async (meta: SessionMeta): Promise<void> => {
  const previous = sessions.get(meta.id);
  sessions.set(meta.id, meta);
  try {
    await invoke("save_session_file", {
      agent: meta.agentId,
      session: meta.id,
      name: META_FILE,
      contents: JSON.stringify(meta),
    });
    setSaveFailed(false);
  } catch (e) {
    console.error("save session.json failed", e);
    setSaveFailed(true);
  }
  // updatedAt alone changes on every flush; only structure is worth waking
  // the other windows for.
  const structural =
    !previous ||
    previous.title !== meta.title ||
    previous.externalId !== meta.externalId ||
    previous.model?.value !== meta.model?.value ||
    previous.model?.effort !== meta.model?.effort ||
    previous.noMemory !== meta.noMemory ||
    JSON.stringify(previous.custom ?? null) !==
      JSON.stringify(meta.custom ?? null) ||
    (previous.formats ?? []).join("|") !== (meta.formats ?? []).join("|");
  if (structural) notifySessionMetaChanged();
  emit();
};

/** Remember the model a run used; a session that has not materialized yet
 * does so here, exactly when its first run starts. */
export const rememberSessionModel = async (
  id: string,
  model: ModelSelection,
  agentId?: string,
): Promise<void> => {
  const meta = sessions.get(id);
  await writeSessionMeta(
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
};

export const readSessionFormatted = async (
  id: string,
): Promise<Record<string, unknown> | null> => {
  const raw = await invoke<string | null>("load_session_file", {
    agent: agentFor(id),
    session: id,
    name: FORMATTED_FILE,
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
    });
    setSaveFailed(false);
  } catch (e) {
    console.error("save formatted.json failed", e);
    setSaveFailed(true);
  }
};

/** Bytes a delete would take with it; confirmations state the loss. */
export const sessionsSize = (agentId: string, ids: string[]) =>
  invoke<number>("sessions_size", { agent: agentId, sessions: ids });
