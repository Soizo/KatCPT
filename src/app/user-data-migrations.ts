/** The two legacy layouts: single-file embedded sessions and flat session
 * folders, both moved under their agent on load so history keeps its owner. */

import { invoke } from "@tauri-apps/api/core";
import type { RawUserData } from "./user-data-schema";
import { FORMATTED_FILE, MESSAGES_FILE, META_FILE } from "./session-index";

/** Single-file backup sessions move from the raw document into agent session
 * folders before hydration can rewrite the YAML. A valid sidecar for the same
 * session under the same agent is the completion marker: leave that folder
 * untouched (first folder wins). Otherwise commit messages (full JSONL, atomic
 * write), then formatted, then the sidecar last; failures propagate. Never
 * mutates `raw`. */
export const migrateInlineSessions = async (
  raw: RawUserData,
): Promise<boolean> => {
  let migrated = false;
  const claimed = new Set<string>();
  for (const profile of raw.profiles)
    for (const agent of profile.agents) {
      if (typeof agent === "string" || !Array.isArray(agent.sessions)) continue;
      for (const session of agent.sessions) {
        if (
          !session ||
          typeof session !== "object" ||
          typeof session.id !== "string" ||
          !session.id ||
          claimed.has(session.id)
        )
          continue;
        const existing = await invoke<string | null>("load_session_file", {
          agent: agent.id,
          session: session.id,
          name: META_FILE,
          profile: profile.id,
        });
        if (existing !== null) {
          try {
            const meta = JSON.parse(existing) as {
              id?: unknown;
              agentId?: unknown;
            } | null;
            if (
              meta &&
              typeof meta === "object" &&
              meta.id === session.id &&
              meta.agentId === agent.id
            ) {
              claimed.add(session.id);
              continue;
            }
          } catch {
            // Broken or half-written sidecar: rebuild from the backup below.
          }
        }
        claimed.add(session.id);
        migrated = true;
        const { messages, formatted, ...meta } = session;
        if (messages && Array.isArray(messages.messages)) {
          const lines = messages.messages.map((item) =>
            JSON.stringify({ op: "append", item }),
          );
          if (messages.headId !== undefined)
            lines.push(
              JSON.stringify({ op: "head", id: messages.headId ?? null }),
            );
          await invoke("save_session_file", {
            agent: agent.id,
            profile: profile.id,
            session: session.id,
            name: MESSAGES_FILE,
            contents: lines.length ? `${lines.join("\n")}\n` : "",
          });
        }
        if (formatted)
          await invoke("save_session_file", {
            agent: agent.id,
            profile: profile.id,
            session: session.id,
            name: FORMATTED_FILE,
            contents: JSON.stringify(formatted),
          });
        await invoke("save_session_file", {
          agent: agent.id,
          profile: profile.id,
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
      }
    }
  return migrated;
};

/** Flat `sessions/<id>` folders predate the agent folders; each one moves
 * under the agent its sidecar names, so history keeps its owner. */
export const migrateSessionFolders = async (data: {
  profiles: { id?: string; agents: (string | { id: string })[] }[];
}): Promise<boolean> => {
  const legacy = (await invoke<string[] | null>("list_legacy_sessions")) ?? [];
  if (!legacy.length) return false;
  const known = new Set(
    data.profiles.flatMap((p) =>
      p.agents.map((a) => (typeof a === "string" ? a : a.id)),
    ),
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
    const ownerProfile =
      data.profiles.find((p) =>
        p.agents.some((a) => (typeof a === "string" ? a : a.id) === agentId),
      )?.id ?? data.profiles[0]?.id;
    await invoke("move_legacy_session", {
      agent: agentId,
      session: id,
      profile: ownerProfile,
    });
    moved = true;
  }
  return moved;
};
