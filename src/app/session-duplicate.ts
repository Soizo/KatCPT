/** Session copies: Duplicate keeps every branch, while Fork keeps the parent
 * chain of one message. Both write the transcript into a fresh runtime
 * session and switch this window to it; only the transcript is copied, so
 * workspace files stay referenced from the original session. */

import { errorMessage } from "./error-message";
import i18n from "./i18n";
import {
  readAgents,
  readSessionMessages,
  readSessionMeta,
  writeSessionMessages,
  writeSessionMeta,
  type SessionMeta,
  type SessionRepository,
} from "./user-data";

/** The runtime surface these actions use; main-item access stays global even
 * when the action starts from a sidebar item's scoped `aui`. */
type SessionCopyAui = {
  threads: {
    getState(): { mainThreadId: string };
    switchToNewThread(): unknown;
    item(selector: "main"): {
      getState(): { id?: string; remoteId?: string };
      initialize(): Promise<{ remoteId: string }>;
    };
    reloadMainThread(): Promise<void> | void;
    __internal_getRawActions?():
      { switchToNewThread(): Promise<void> } | undefined;
  };
};

/** A full transcript copy: every branch message and the original head. */
export const copyRepository = (
  repository: SessionRepository | null | undefined,
): SessionRepository => {
  const source = repository ?? { messages: [] };
  return {
    ...(source.headId !== undefined ? { headId: source.headId } : {}),
    messages: source.messages.map((item) => ({ ...item })),
  };
};

/** Only the chain from the root to `messageId`, inclusive; the new head is
 * that message. Returns undefined when the target is not in the repository. */
export const repositoryUpTo = (
  repository: SessionRepository | null | undefined,
  messageId: string,
): SessionRepository | undefined => {
  if (!repository) return undefined;
  const byId = new Map(
    repository.messages.map((item) => [String(item.message.id), item]),
  );
  if (!byId.has(messageId)) return undefined;

  const chain: SessionRepository["messages"] = [];
  const seen = new Set<string>();
  let current = byId.get(messageId);
  while (current) {
    const id = String(current.message.id);
    if (seen.has(id)) break;
    seen.add(id);
    chain.push({ ...current });
    if (current.parentId === null) break;
    current = byId.get(current.parentId);
  }
  chain.reverse();
  return { headId: messageId, messages: chain };
};

const copyTitle = (title: string | undefined, mode: "duplicate" | "fork") => {
  const base = title?.trim() || i18n.t("session.new");
  return i18n.t(
    mode === "duplicate" ? "session.duplicateTitle" : "session.forkTitle",
    { title: base },
  );
};

/** Switch the window to a fresh session, initialize its sidecar through the
 * adapter, then replace the empty transcript and metadata with the copy. */
const writeCopiedSession = async (
  aui: SessionCopyAui,
  repository: SessionRepository,
  sourceMeta: SessionMeta | undefined,
  mode: "duplicate" | "fork",
): Promise<void> => {
  const raw = aui.threads.__internal_getRawActions?.();
  const previousMain = aui.threads.getState().mainThreadId;
  if (raw) await raw.switchToNewThread();
  else await Promise.resolve(aui.threads.switchToNewThread());

  // The public client action returns before the switch commits; wait for the
  // main id to move so item("main") names the fresh draft.
  let attempts = 0;
  while (aui.threads.getState().mainThreadId === previousMain) {
    if (++attempts > 500) throw new Error("new session did not open");
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  const item = aui.threads.item("main");
  const created = await item.initialize();
  const id = created.remoteId || item.getState().remoteId || item.getState().id;
  if (!id) throw new Error("new session has no id");

  await writeSessionMessages(id, repository);
  const stored = readSessionMeta(id);
  const agentId =
    stored?.agentId ?? sourceMeta?.agentId ?? readAgents().activeAgentId;
  await writeSessionMeta({
    id,
    agentId,
    title: copyTitle(sourceMeta?.title, mode),
    createdAt: stored?.createdAt ?? Date.now(),
    ...(sourceMeta?.model ? { model: sourceMeta.model } : {}),
    ...(sourceMeta?.noMemory !== undefined
      ? { noMemory: sourceMeta.noMemory }
      : {}),
  });
  await aui.threads.reloadMainThread();
};

/** Copy the whole session transcript into a new session and switch to it. */
export const duplicateSession = async (
  aui: SessionCopyAui,
  sourceId: string,
): Promise<void> => {
  try {
    const repository = copyRepository(await readSessionMessages(sourceId));
    const sourceMeta = readSessionMeta(sourceId);
    await writeCopiedSession(aui, repository, sourceMeta, "duplicate");
  } catch (error) {
    console.error("duplicate session failed", errorMessage(error));
  }
};

/** Copy the root-to-message chain into a new session and switch to it. A
 * missing target fails before the new session is opened. */
export const forkSession = async (
  aui: SessionCopyAui,
  sourceId: string,
  messageId: string,
): Promise<void> => {
  try {
    const repository = await readSessionMessages(sourceId);
    const fork = repositoryUpTo(repository, messageId);
    if (!fork) {
      console.error("fork session failed: message not found", messageId);
      return;
    }
    const sourceMeta = readSessionMeta(sourceId);
    await writeCopiedSession(aui, fork, sourceMeta, "fork");
  } catch (error) {
    console.error("fork session failed", errorMessage(error));
  }
};
