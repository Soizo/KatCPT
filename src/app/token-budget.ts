/** When a conversation is large enough to compact. The model's own window is
 * the hard ceiling, but a long prompt is slow and expensive long before that,
 * so the budget stops at a working set rather than the advertised maximum. */

import type { ModelMessage } from "ai";

/** A model with a million-token window would otherwise never compact. */
export const AUTO_COMPACT_CAP = 120_000;

/** The persona, reminder and tool block are not in the stored messages; this
 * covers them when a provider does not report usage. */
export const PROMPT_OVERHEAD_TOKENS = 12_000;

/** Leave room for the answer and the next turn, but never squeeze a small
 * model below a useful working set. `undefined` means the catalog has no
 * window for this model (custom endpoints, a stale cache). */
export const compactBudget = (contextWindow?: number): number => {
  if (!contextWindow || contextWindow <= 0) return AUTO_COMPACT_CAP;
  return Math.max(
    32_000,
    Math.min(AUTO_COMPACT_CAP, Math.floor(contextWindow * 0.75)),
  );
};

const CJK =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;

/** A conservative estimate for providers that do not report usage. CJK
 * scripts tokenize near one character per token; Latin text is roughly one
 * token per 3.5 characters. */
export const estimateTextTokens = (text: string): number => {
  const cjk = text.match(CJK)?.length ?? 0;
  return Math.ceil(cjk + (text.length - cjk) / 3.5);
};

/** The exact prompt the next run would send, minus the persona and tool
 * block. The caller adds a fixed allowance for those. */
export const estimateModelTokens = (
  messages: readonly ModelMessage[],
): number =>
  messages.reduce((total, message) => {
    if (typeof message.content === "string")
      return total + estimateTextTokens(message.content);
    return (
      total +
      message.content.reduce((sum, part) => {
        if (part.type === "text" || part.type === "reasoning")
          return sum + estimateTextTokens(part.text);
        return sum + estimateTextTokens(JSON.stringify(part));
      }, 0)
    );
  }, 0);
