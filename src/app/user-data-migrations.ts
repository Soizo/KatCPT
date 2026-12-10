/** The two legacy layouts: single-file embedded sessions and flat session
 * folders, both moved under their agent on load so history keeps its owner. */

import { invoke } from "@tauri-apps/api/core";
import type {
  Agent,
  SessionMeta,
  SessionRepository,
  UserData,
} from "./user-data-schema";
import {
  FORMATTED_FILE,
  MESSAGES_FILE,
  META_FILE,
  sessions,
} from "./session-index";

/** Single-file era embedded sessions move into the agent's session folder;
 * the first folder wins an id so session ids stay globally unique. */
export const migrateSessions = async (data: UserData): Promise<boolean> => {
  let changed = false;
  for (const profile of data.profiles)
    for (const agent of profile.agents) {
      const legacy = agent as Agent & {
        sessions?: (Partial<SessionMeta> & {
          id: string;
          messages?: SessionRepository;
          formatted?: Record<string, unknown>;
        })[];
      };
      if (!legacy.sessions) continue;
      changed = true;
      const embedded = legacy.sessions;
      delete legacy.sessions;
      for (const session of embedded) {
        if (!session?.id || sessions.has(session.id)) continue;
        const { messages, formatted, ...meta } = session;
        await invoke("save_session_file", {
          agent: agent.id,
          session: session.id,
          name: META_FILE,
          contents: JSON.stringify({
            ...meta,
            id: session.id,
            agentId: agent.id,
            title: meta.title ?? "",
            createdAt: meta.createdAt ?? Date.now(),
          }),
        });
        if (messages)
          await invoke("append_session_file", {
            agent: agent.id,
            session: session.id,
            name: MESSAGES_FILE,
            contents:
              messages.messages
                .map((item) => JSON.stringify({ op: "append", item }))
                .join("\n") +
              (messages.headId
                ? `\n${JSON.stringify({ op: "head", id: messages.headId })}`
                : "") +
              "\n",
          });
        if (formatted)
          await invoke("save_session_file", {
            agent: agent.id,
            session: session.id,
            name: FORMATTED_FILE,
            contents: JSON.stringify(formatted),
          });
        sessions.set(session.id, {
          ...meta,
          id: session.id,
          agentId: agent.id,
          title: meta.title ?? "",
          createdAt: meta.createdAt ?? Date.now(),
        } as SessionMeta);
      }
    }
  return changed;
};

/** Flat `sessions/<id>` folders predate the agent folders; each one moves
 * under the agent its sidecar names, so history keeps its owner. */
export const migrateSessionFolders = async (
  data: UserData,
): Promise<boolean> => {
  const legacy = (await invoke<string[] | null>("list_legacy_sessions")) ?? [];
  if (!legacy.length) return false;
  const known = new Set(
    data.profiles.flatMap((p) => p.agents.map((a) => a.id)),
  );
  let moved = false;
  for (const id of legacy) {
    const raw = await invoke<string | null>("load_legacy_session_file", {
      session: id,
      name: META_FILE,
    });
    if (!raw) continue;
    let agentId: unknown;
    try {
      agentId = (JSON.parse(raw) as { agentId?: unknown }).agentId;
    } catch {
      continue; // Hand-broken sidecar: leave it for the user to fix.
    }
    if (typeof agentId !== "string" || !known.has(agentId)) continue;
    await invoke("move_legacy_session", { agent: agentId, session: id });
    moved = true;
  }
  return moved;
};
