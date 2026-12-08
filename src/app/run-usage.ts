/** The input tokens the provider reported for the newest run's last step in
 * a session. Auto-compaction reads this after a turn; it is the prompt size
 * the next turn starts from, including the persona, reminder and tool block.
 * Never the `totalUsage` sum: a tool loop resends the growing prompt once per
 * step, so the sum overstates the context by the number of steps. */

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
