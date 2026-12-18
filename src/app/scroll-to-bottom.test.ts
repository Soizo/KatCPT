import { describe, expect, it } from "vitest";
import { isScrollToBottomVisible } from "./scroll-to-bottom";

describe("isScrollToBottomVisible", () => {
  it("stays hidden while a screenful or less remains below", () => {
    // Content fits the viewport: nothing to scroll to.
    expect(
      isScrollToBottomVisible({
        scrollHeight: 800,
        scrollTop: 0,
        clientHeight: 800,
      }),
    ).toBe(false);
    // At the bottom.
    expect(
      isScrollToBottomVisible({
        scrollHeight: 3000,
        scrollTop: 2200,
        clientHeight: 800,
      }),
    ).toBe(false);
    // Only the reserved breathing room (well under a screen) remains.
    expect(
      isScrollToBottomVisible({
        scrollHeight: 3000,
        scrollTop: 2144,
        clientHeight: 800,
      }),
    ).toBe(false);
    // Exactly one screen below is still not "more than a screen".
    expect(
      isScrollToBottomVisible({
        scrollHeight: 3000,
        scrollTop: 1400,
        clientHeight: 800,
      }),
    ).toBe(false);
  });

  it("appears once more than a screenful is below", () => {
    expect(
      isScrollToBottomVisible({
        scrollHeight: 3000,
        scrollTop: 1399,
        clientHeight: 800,
      }),
    ).toBe(true);
    expect(
      isScrollToBottomVisible({
        scrollHeight: 5000,
        scrollTop: 0,
        clientHeight: 800,
      }),
    ).toBe(true);
  });
});
