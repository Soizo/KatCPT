/** Transient per-call attempt trail for the search chain: which sources a
 * running web_search has tried, in order. Entries live only while the call
 * runs; endAttempts removes them so nothing persists into the transcript. */

const trails = new Map<string, string[]>();
const listeners = new Set<() => void>();

const emit = () => {
  for (const listener of listeners) listener();
};

export const subscribeSearchProgress = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const searchProgress = (toolCallId: string): string | null =>
  trails.get(toolCallId)?.join(" → ") ?? null;

export const beginAttempt = (toolCallId: string, label: string) => {
  const trail = trails.get(toolCallId) ?? [];
  trail.push(label);
  trails.set(toolCallId, trail);
  emit();
};

export const endAttempts = (toolCallId: string) => {
  if (trails.delete(toolCallId)) emit();
};
