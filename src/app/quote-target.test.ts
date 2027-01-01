import { describe, expect, it, vi } from "vitest";
import { registerEditQuoteTarget, writeQuote } from "./quote-target";

describe("quote target routing", () => {
  it("writes into the open edit composer instead of the thread composer while editing", () => {
    const editSetQuote = vi.fn();
    const setThreadQuote = vi.fn();
    const unregister = registerEditQuoteTarget({ setQuote: editSetQuote });

    try {
      expect(
        writeQuote({ text: "selected", messageId: "m2", setThreadQuote }),
      ).toBe("edit");
      expect(editSetQuote).toHaveBeenCalledWith({
        text: "selected",
        messageId: "m2",
      });
      expect(setThreadQuote).not.toHaveBeenCalled();
    } finally {
      unregister();
    }

    expect(writeQuote({ text: "later", messageId: "m3", setThreadQuote })).toBe(
      "thread",
    );
    expect(setThreadQuote).toHaveBeenCalledWith({
      text: "later",
      messageId: "m3",
    });
  });

  it("lets a newer editor survive a stale cleanup callback", () => {
    const staleSetQuote = vi.fn();
    const currentSetQuote = vi.fn();
    const unregisterStale = registerEditQuoteTarget({
      setQuote: staleSetQuote,
    });
    const unregisterCurrent = registerEditQuoteTarget({
      setQuote: currentSetQuote,
    });

    unregisterStale();
    const setThreadQuote = vi.fn();
    expect(writeQuote({ text: "fresh", messageId: "m4", setThreadQuote })).toBe(
      "edit",
    );
    expect(currentSetQuote).toHaveBeenCalledWith({
      text: "fresh",
      messageId: "m4",
    });
    expect(staleSetQuote).not.toHaveBeenCalled();

    unregisterCurrent();
    expect(writeQuote({ text: "after", messageId: "m5", setThreadQuote })).toBe(
      "thread",
    );
  });
});
