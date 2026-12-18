/** Shared model-history diet boundaries: the runtime applies them when it
 * builds the prompt and recall reads the same boundary to decide what the
 * model can no longer see. */

import type { ThreadMessage } from "@assistant-ui/react";
import { isCommandMessage } from "./command-message";
import { isCompactionCheckpoint } from "./compact";

/** Images and file attachments ride only on the newest user turns; older
 * turns keep a short placeholder so repeated history cannot carry every image
 * again. Pinning an attachment skips the diet for that attachment. */
export const KEEP_FULL_MEDIA_TURNS = 2;

/** The user message ids whose attachments still replay in full. Callers pass
 * the post-compaction slice the model history starts from. */
export const fullMediaMessageIds = (
  messages: readonly ThreadMessage[],
): Set<string> => {
  const userMessages = messages.filter(
    (message) => message.role === "user" && !isCommandMessage(message),
  );
  return new Set(
    userMessages
      .filter((message) => !isCompactionCheckpoint(message))
      .slice(-KEEP_FULL_MEDIA_TURNS)
      .map((message) => message.id),
  );
};
