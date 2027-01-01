/** Session tool overrides. The menu writes them through the thread list item,
 * but a run can start before that asynchronous write lands, so the latest
 * choice is also mirrored in memory until the stored session catches up. */

import {
  normalizeConnectorOverrides,
  normalizeDisabledToolGroups,
  normalizeToolOverrides,
  normalizeToolOverridesV2,
  type ConnectorOverrides,
  type ToolOverrides,
} from "./tool-registry";
import { readSessionMeta } from "./user-data";

/** V2 sparse overrides keyed by session id, bridged across async sidecar writes. */
const pending = new Map<string, ToolOverrides>();
const pendingGroups = new Map<string, string[]>();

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

/** Paused tool groups for a session; falls back to the agent's own paused set
 * until the session sets its own. */
export const readSessionDisabledGroups = (
  sessionId: string | undefined,
  agentDefault: readonly string[] = [],
): string[] => {
  const stored = (): string[] | undefined => {
    if (!sessionId) return undefined;
    const raw = readSessionMeta(sessionId)?.custom?.disabledToolGroups;
    return Array.isArray(raw) ? normalizeDisabledToolGroups(raw) : undefined;
  };
  if (sessionId && pendingGroups.has(sessionId))
    return pendingGroups.get(sessionId) ?? [];
  return stored() ?? [...agentDefault];
};

export const rememberSessionDisabledGroups = (
  sessionId: string,
  groups: readonly string[],
): void => {
  pendingGroups.set(sessionId, normalizeDisabledToolGroups(groups));
};

const pendingConnectors = new Map<string, ConnectorOverrides>();

export const readSessionConnectorOverrides = (
  sessionId: string | undefined,
): ConnectorOverrides => {
  if (!sessionId) return {};
  const live = pendingConnectors.get(sessionId);
  if (live) return live;
  return normalizeConnectorOverrides(
    readSessionMeta(sessionId)?.custom?.connectorOverrides,
  );
};

export const rememberSessionConnectorOverrides = (
  sessionId: string,
  overrides: ConnectorOverrides,
): void => {
  pendingConnectors.set(sessionId, normalizeConnectorOverrides(overrides));
};

export const clearSessionToolOverrides = (sessionId: string): void => {
  pending.delete(sessionId);
  pendingGroups.delete(sessionId);
  pendingConnectors.delete(sessionId);
};
