/** Cross-window broadcasts. The chat and Preferences webviews are separate
 * JavaScript contexts, so each keeps its own store cache; after a write the
 * source window emits, and the other window re-reads what changed. The random
 * source token keeps a window from reacting to its own event. */

import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";

const USER_DATA_EVENT = "katcpt:user-data-changed";
const CATALOG_EVENT = "katcpt:catalog-changed";

const source =
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);

type Payload = { source?: string };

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
