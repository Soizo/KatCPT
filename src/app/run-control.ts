/** Registry of live chat runs by session. The native queue's Run now button
 * moves an item to the steer lane and aborts the active run through this
 * module so the queue can dispatch that item next. Aborting here never
 * touches the runtime's own signal, so the queue keeps its items instead of
 * pausing or clearing them. */

const activeRuns = new Map<string, Set<AbortController>>();

/** An AbortError with a recognizable marker: the runtime treats it as a
 * cancelled message and the dev trace can tell it apart from a Stop. */
export class RunInterruptError extends Error {
  readonly interrupt = "run-now";

  constructor() {
    super("Interrupted to run a queued message now.");
    this.name = "AbortError";
  }
}

/** Track one adapter run. Returns an idempotent unregister function. */
export const registerSessionRun = (
  sessionId: string | undefined,
  controller: AbortController,
): (() => void) => {
  if (!sessionId) return () => {};
  let controllers = activeRuns.get(sessionId);
  if (!controllers) {
    controllers = new Set();
    activeRuns.set(sessionId, controllers);
  }
  controllers.add(controller);
  return () => {
    const current = activeRuns.get(sessionId);
    if (!current) return;
    current.delete(controller);
    if (current.size === 0) activeRuns.delete(sessionId);
  };
};

/** Abort every live run for the session. Returns false when no run is
 * active (for example, its queue item already settled). */
export const interruptSessionRun = (sessionId: string | undefined): boolean => {
  if (!sessionId) return false;
  const controllers = activeRuns.get(sessionId);
  if (!controllers || controllers.size === 0) return false;
  let interrupted = false;
  for (const controller of [...controllers]) {
    if (controller.signal.aborted) continue;
    controller.abort(new RunInterruptError());
    interrupted = true;
  }
  return interrupted;
};
