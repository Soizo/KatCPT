/** Session tool overrides. The menu writes them through the thread list item,
 * but a run can start before that asynchronous write lands, so the latest
 * choice is also mirrored in memory until the stored session catches up. */

import {
  normalizeToolOverrides,
  type ToolOverrides,
} from "./tool-registry";
import { readSessionMeta } from "./user-data";

const pending = new Map<string, ToolOverrides>();

export const readSessionToolOverrides = (
  sessionId: string | undefined,
): ToolOverrides => {
  if (!sessionId) return {};
  const live = pending.get(sessionId);
  if (live) return live;
  return normalizeToolOverrides(readSessionMeta(sessionId)?.custom?.tools);
};

export const rememberSessionToolOverrides = (
  sessionId: string,
  overrides: ToolOverrides,
): void => {
  pending.set(sessionId, overrides);
};

export const clearSessionToolOverrides = (sessionId: string): void => {
  pending.delete(sessionId);
};
