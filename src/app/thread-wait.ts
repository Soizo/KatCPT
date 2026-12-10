import type { AssistantClient, ThreadMessage } from "@assistant-ui/react";

const HEAD_TIMEOUT_MS = 15_000;

/** Resolves once the active branch's tail changes. The runtime's append API is
 * fire-and-forget, so this is how a caller waits for its own append to land.
 * A failed append leaves the head unchanged; the timeout keeps the editor from
 * staying busy forever. */
export const waitForHeadChange = (
  aui: AssistantClient,
  previous: string | undefined,
  timeoutMs = HEAD_TIMEOUT_MS,
): Promise<void> =>
  new Promise((resolve, reject) => {
    let settled = false;
    let unsubscribe = () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      unsubscribe();
      if (error) reject(error);
      else resolve();
    };
    const check = () => {
      if (aui.thread.getState().messages.at(-1)?.id === previous) return;
      finish();
    };
    unsubscribe = aui.subscribe(check);
    timer = setTimeout(
      () => finish(new Error("Timed out waiting for the message to land.")),
      timeoutMs,
    );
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
    const append = Promise.resolve(
      aui.thread.append({
        role: message.role,
        content: message.content,
        attachments: message.attachments,
        metadata: message.metadata,
        createdAt: message.createdAt,
        startRun: false,
      }),
    );
    // A rejected append surfaces its real cause now, not as the head timeout.
    await Promise.race([
      landed,
      append.then(() => new Promise<never>(() => {})),
    ]);
  }
};
