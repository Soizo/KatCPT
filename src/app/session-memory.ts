/** Session-level no-memory mode: every run in the session is one-shot, seeing
 * only its own current user turn. The flag lives on the session sidecar so it
 * survives restarts and the store's structural write broadcasts it across
 * windows. */

import { readSessionMeta, writeSessionMeta } from "./user-data";

export const readSessionNoMemory = (sessionId: string | undefined): boolean =>
  !!sessionId && readSessionMeta(sessionId)?.noMemory === true;

export const setSessionNoMemory = async (
  sessionId: string | undefined,
  enabled: boolean,
): Promise<void> => {
  if (!sessionId) return;
  const meta = readSessionMeta(sessionId);
  if (!meta) return;
  await writeSessionMeta({ ...meta, noMemory: enabled });
};
