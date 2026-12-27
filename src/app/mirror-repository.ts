import type { ExportedMessageRepository } from "@assistant-ui/core";

/** A delta cannot go straight through thread.import: validation starts from an
 * empty repository and therefore requires all parents. Merge into the local
 * self-contained repository first; undefined means the full snapshot carrying
 * this message has not arrived yet. */
export const mergeMirrorDelta = (
  current: ExportedMessageRepository,
  incoming: ExportedMessageRepository,
): ExportedMessageRepository | undefined => {
  const changes = new Map(
    incoming.messages.map((item) => [item.message.id, item]),
  );
  let merged = 0;
  const messages = current.messages.map((item) => {
    const change = changes.get(item.message.id);
    if (!change) return item;
    merged += 1;
    return change;
  });
  if (merged !== changes.size) return undefined;
  return { ...current, headId: incoming.headId, messages };
};
