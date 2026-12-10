/** The mid-run interrupt-send. The local runtime's queue driver has no cancel
 * hook, so a native mid-run send only steers ("process next"). Cancelling
 * first aborts the reply now; the send then lands in the native queue, which
 * dispatches it as soon as the cancelled run settles. Order matters:
 * cancelRun clears pending queue items, so a send placed before the cancel
 * would be wiped by it. */

import type { AssistantClient, AssistantState } from "@assistant-ui/react";

/** Only a plain mid-run send with content interrupts; voice sessions keep
 * their own send path, and command submits never reach this. */
export const isInterruptSend = (
  s: Pick<AssistantState, "thread" | "composer">,
): boolean =>
  s.thread.isRunning &&
  s.thread.capabilities.queue &&
  s.thread.voice === undefined &&
  !s.composer.isEmpty;

export const interruptAndSend = (aui: AssistantClient): void => {
  aui.thread.cancelRun();
  void aui.composer.send();
};
