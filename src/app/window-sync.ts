/** Cross-window broadcasts. Every chat and Preferences webview is a separate
 * JavaScript context, so each keeps its own store cache; after a write the
 * source window emits, and the other windows re-read what changed. The random
 * source token keeps a window from reacting to its own event. */

import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";

const USER_DATA_EVENT = "katcpt:user-data-changed";
const CATALOG_EVENT = "katcpt:catalog-changed";
const SESSION_META_EVENT = "katcpt:session-meta-changed";
const SESSION_MESSAGES_EVENT = "katcpt:session-messages-changed";

const source =
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);

type Payload = { source?: string; sessionId?: string };

const broadcast = (event: string) => {
  void emit(event, { source } satisfies Payload).catch(() => {});
};

const subscribe = (event: string, handler: () => void): Promise<UnlistenFn> =>
  listen<Payload>(event, (event) => {
    if (event.payload?.source === source) return;
    handler();
  }).catch(() => () => {});

export const notifyUserDataChanged = () => broadcast(USER_DATA_EVENT);

export const notifyCatalogChanged = () => broadcast(CATALOG_EVENT);

export const onOtherWindowUserDataChange = (handler: () => void) =>
  subscribe(USER_DATA_EVENT, handler);

export const onOtherWindowCatalogChange = (handler: () => void) =>
  subscribe(CATALOG_EVENT, handler);

/** A session sidecar changed structure (new session, rename, archive, model),
 * so every window should rescan the session index. */
export const notifySessionMetaChanged = () => broadcast(SESSION_META_EVENT);

export const onOtherWindowSessionMetaChange = (handler: () => void) =>
  subscribe(SESSION_META_EVENT, handler);

/** Message flushes happen while a run streams; coalesce them so a second
 * window on the same session reloads at a readable pace instead of on every
 * 500 ms update. */
const messageTimers = new Map<string, ReturnType<typeof setTimeout>>();

export const notifySessionMessagesChanged = (sessionId: string) => {
  if (!sessionId || messageTimers.has(sessionId)) return;
  messageTimers.set(
    sessionId,
    setTimeout(() => {
      messageTimers.delete(sessionId);
      void emit(SESSION_MESSAGES_EVENT, {
        source,
        sessionId,
      } satisfies Payload).catch(() => {});
    }, 750),
  );
};

export const onOtherWindowSessionMessagesChange = (
  handler: (sessionId: string) => void,
): Promise<UnlistenFn> =>
  listen<Payload>(SESSION_MESSAGES_EVENT, (event) => {
    if (event.payload?.source === source) return;
    if (event.payload?.sessionId) handler(event.payload.sessionId);
  }).catch(() => () => {});
