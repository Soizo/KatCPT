/** Pinned attachment ids live in the session sidecar's free-form `custom`
 * record. Pinned media skips the history diet, so an image or file can stay
 * in the model's prompt after its turn leaves the newest-two window. */

import { readSessionMeta, writeSessionMeta } from "./user-data";

export const PINNED_ATTACHMENTS_KEY = "pinnedAttachments";

export const readPinnedAttachmentIds = (
  sessionId: string | undefined,
): string[] => {
  if (!sessionId) return [];
  const raw = readSessionMeta(sessionId)?.custom?.[PINNED_ATTACHMENTS_KEY];
  if (!Array.isArray(raw)) return [];
  return raw.filter((id): id is string => typeof id === "string");
};

/** A primitive snapshot so `useSyncExternalStore` stays referentially stable. */
export const pinnedAttachmentSnapshot = (
  sessionId: string | undefined,
): string => JSON.stringify(readPinnedAttachmentIds(sessionId));

/** Explicit set/clear for tool calls: pin adds the id, unpin removes it. */
export const setPinnedAttachment = async (
  sessionId: string | undefined,
  attachmentId: string,
  pinned: boolean,
): Promise<boolean> => {
  if (!sessionId || !attachmentId) return false;
  const meta = readSessionMeta(sessionId);
  if (!meta) return false;
  const current = readPinnedAttachmentIds(sessionId);
  const next = pinned
    ? current.includes(attachmentId)
      ? current
      : [...current, attachmentId]
    : current.filter((id) => id !== attachmentId);
  if (
    next.length === current.length &&
    next.every((id, index) => id === current[index])
  )
    return false;
  const custom = { ...(meta.custom ?? {}) };
  if (next.length) custom[PINNED_ATTACHMENTS_KEY] = next;
  else delete custom[PINNED_ATTACHMENTS_KEY];
  await writeSessionMeta({ ...meta, custom });
  return true;
};

export const togglePinnedAttachment = async (
  sessionId: string | undefined,
  attachmentId: string,
): Promise<void> => {
  if (!sessionId || !attachmentId) return;
  await setPinnedAttachment(
    sessionId,
    attachmentId,
    !readPinnedAttachmentIds(sessionId).includes(attachmentId),
  );
};
