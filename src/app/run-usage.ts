/** The input tokens the provider reported for the newest run in a session.
 * Auto-compaction reads this after a turn; it is the exact prompt size the
 * model just saw, including the persona, reminder and tool block. */

export type RunUsage = {
  inputTokens: number;
  outputTokens?: number;
  at: number;
};

const usage = new Map<string, RunUsage>();

export const rememberRunUsage = (
  threadId: string | undefined,
  inputTokens: number | undefined,
  outputTokens?: number | undefined,
): void => {
  if (!threadId || inputTokens === undefined || inputTokens <= 0) return;
  usage.set(threadId, {
    inputTokens,
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    at: Date.now(),
  });
};

export const readRunUsage = (
  threadId: string | undefined,
): RunUsage | undefined => (threadId ? usage.get(threadId) : undefined);

/** A deleted or switched-away session should not keep stale numbers. */
export const forgetRunUsage = (threadId: string): void => {
  usage.delete(threadId);
};
