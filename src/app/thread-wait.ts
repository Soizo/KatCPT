import type { AssistantClient } from "@assistant-ui/react";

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
