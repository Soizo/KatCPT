/** One-step undo for message deletion. A short-lived per-window offer holds the
 * repository snapshots from before and after the delete; restoring merges the
 * deleted node back without dropping turns added in the meantime. */

import type { ExportedMessageRepository } from "@assistant-ui/react";

export type MessageUndoOffer = {
  key: number;
  sessionId?: string;
  messageId: string;
  before: ExportedMessageRepository;
  after: ExportedMessageRepository;
  expiresAt: number;
};

export const MESSAGE_UNDO_TTL_MS = 15000;

let offer: MessageUndoOffer | null = null;
let sequence = 0;
const listeners = new Set<() => void>();

export const subscribeMessageUndo = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const readMessageUndo = () => offer;

export const publishMessageUndo = (
  input: Omit<MessageUndoOffer, "key" | "expiresAt">,
  ttlMs = MESSAGE_UNDO_TTL_MS,
): MessageUndoOffer => {
  sequence += 1;
  offer = { ...input, key: sequence, expiresAt: Date.now() + ttlMs };
  for (const listener of listeners) listener();
  return offer;
};

export const clearMessageUndo = (key?: number) => {
  if (!offer) return;
  if (key !== undefined && offer.key !== key) return;
  offer = null;
  for (const listener of listeners) listener();
};

/** Reinsert the deleted message and reattach its original direct children
 * that still sit at its former parent. New messages and moved branches in
 * `current` are left untouched; head is restored only when the user has not
 * moved it since the deletion. */
export const restoreDeletedMessage = (
  deletedId: string,
  before: ExportedMessageRepository,
  after: ExportedMessageRepository,
  current: ExportedMessageRepository,
): ExportedMessageRepository => {
  const entry = before.messages.find(
    (item) => String(item.message.id) === deletedId,
  );
  if (!entry) return current;
  if (current.messages.some((item) => String(item.message.id) === deletedId))
    return current;

  const childIds = new Set(
    before.messages
      .filter((item) => item.parentId === deletedId)
      .map((item) => String(item.message.id)),
  );
  const messages = current.messages.map((item) => {
    const id = String(item.message.id);
    if (childIds.has(id) && item.parentId === entry.parentId) {
      return { ...item, parentId: deletedId };
    }
    return item;
  });

  let insertAt = messages.findIndex((item) => item.parentId === deletedId);
  if (insertAt < 0 && entry.parentId !== null) {
    const parentIndex = messages.findIndex(
      (item) => String(item.message.id) === entry.parentId,
    );
    if (parentIndex >= 0) insertAt = parentIndex + 1;
  }
  if (insertAt < 0) insertAt = messages.length;
  messages.splice(insertAt, 0, entry);

  const headUnchanged = (current.headId ?? null) === (after.headId ?? null);
  const candidateHead = headUnchanged
    ? (before.headId ?? null)
    : (current.headId ?? null);
  const headId =
    candidateHead !== null &&
    !messages.some((item) => String(item.message.id) === candidateHead)
      ? null
      : candidateHead;
  return { headId, messages };
};
