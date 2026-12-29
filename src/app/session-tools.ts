/** Session tool overrides. The menu writes them through the thread list item,
 * but a run can start before that asynchronous write lands, so the latest
 * choice is also mirrored in memory until the stored session catches up. */

import {
  normalizeToolOverrides,
  normalizeToolOverridesV2,
  type ToolOverrides,
} from "./tool-registry";
import { readSessionMeta } from "./user-data";

/** V2 sparse overrides keyed by session id, bridged across async sidecar writes. */
const pending = new Map<string, ToolOverrides>();

export const readSessionToolOverrides = (
  sessionId: string | undefined,
): ToolOverrides => {
  if (!sessionId) return {};
  const live = pending.get(sessionId);
  if (live) return live;
  const custom = readSessionMeta(sessionId)?.custom;
  if (custom?.toolOverridesV2 !== undefined)
    return normalizeToolOverridesV2(custom.toolOverridesV2);
  return normalizeToolOverrides(custom?.tools);
};

export const rememberSessionToolOverrides = (
  sessionId: string,
  overrides: ToolOverrides,
): void => {
  pending.set(sessionId, normalizeToolOverridesV2(overrides));
};

export const clearSessionToolOverrides = (sessionId: string): void => {
  pending.delete(sessionId);
};
