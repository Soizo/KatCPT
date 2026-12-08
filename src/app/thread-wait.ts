import type { AssistantClient, ThreadMessage } from "@assistant-ui/react";

/** Resolves once the active branch's tail changes. The runtime's append API is
 * fire-and-forget, so this is how a caller waits for its own append to land. */
export const waitForHeadChange = (
  aui: AssistantClient,
  previous: string | undefined,
): Promise<void> =>
  new Promise((resolve) => {
    let unsubscribe = () => {};
    const check = () => {
      if (aui.thread.getState().messages.at(-1)?.id === previous) return;
      unsubscribe();
      resolve();
    };
    unsubscribe = aui.subscribe(check);
    check();
  });

/** Copy the messages after an edited one onto the new branch, in order. */
export const copyTail = async (
  aui: AssistantClient,
  tail: readonly ThreadMessage[],
) => {
  for (const message of tail) {
    const head = aui.thread.getState().messages.at(-1)?.id;
    const landed = waitForHeadChange(aui, head);
    aui.thread.append({
      role: message.role,
      content: message.content,
      attachments: message.attachments,
      metadata: message.metadata,
      createdAt: message.createdAt,
      startRun: false,
    });
    await landed;
  }
};
