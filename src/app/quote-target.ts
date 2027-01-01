/** Routes Quote actions to the open normal user editor's edit composer while
 *  one is mounted, and falls back to the thread composer otherwise. */

import type { QuoteInfo } from "@assistant-ui/react";

type EditQuoteTarget = {
  setQuote: (quote: QuoteInfo) => void;
};

let activeEditTarget: (EditQuoteTarget & { token: object }) | null = null;

/** Registers a mounted normal user editor's edit composer. Cleanup clears only
 *  that editor's own registration, never a newer editor's. */
export const registerEditQuoteTarget = (
  target: EditQuoteTarget,
): (() => void) => {
  const token = {};
  activeEditTarget = { ...target, token };
  return () => {
    if (activeEditTarget?.token === token) activeEditTarget = null;
  };
};

export const writeQuote = ({
  text,
  messageId,
  setThreadQuote,
}: {
  text: string;
  messageId: string;
  setThreadQuote: (quote: QuoteInfo) => void;
}): "edit" | "thread" => {
  const quote: QuoteInfo = { text, messageId };
  if (activeEditTarget) {
    activeEditTarget.setQuote(quote);
    return "edit";
  }
  setThreadQuote(quote);
  return "thread";
};
