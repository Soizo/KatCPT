/** Pure helpers for the in-session find bar: one match per user/assistant
 * message whose text parts contain the query, and wrap-around navigation. */

import { isCommandMessage } from "./command-message";
import { matchTier } from "./session-search";

export const findSessionMatches = (
  messages: readonly unknown[],
  query: string,
): string[] => {
  const needle = query.trim();
  if (!needle) return [];
  const matches: string[] = [];
  const seen = new Set<string>();
  for (const item of messages) {
    if (!item || typeof item !== "object") continue;
    const message = item as {
      id?: unknown;
      role?: unknown;
      content?: unknown;
    };
    if (message.role !== "user" && message.role !== "assistant") continue;
    if (isCommandMessage(message as Parameters<typeof isCommandMessage>[0]))
      continue;
    if (typeof message.id !== "string" && typeof message.id !== "number")
      continue;
    if (!Array.isArray(message.content)) continue;
    const text = message.content
      .flatMap((part) =>
        part &&
        typeof part === "object" &&
        (part as { type?: unknown }).type === "text" &&
        typeof (part as { text?: unknown }).text === "string"
          ? [(part as { text: string }).text]
          : [],
      )
      .join("\n");
    if (matchTier(text, needle) === null) continue;
    const id = String(message.id);
    if (seen.has(id)) continue;
    seen.add(id);
    matches.push(id);
  }
  return matches;
};

/** Step `delta` (normally +1 / -1) through `total` matches, wrapping around
 * both ends. An empty list has no active match. */
export const stepMatchIndex = (
  current: number,
  delta: number,
  total: number,
): number => {
  if (total <= 0) return -1;
  const inRange = current >= 0 && current < total;
  const base = inRange ? current : delta >= 0 ? -1 : 0;
  return (((base + delta) % total) + total) % total;
};
