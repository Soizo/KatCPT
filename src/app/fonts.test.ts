// @vitest-environment happy-dom

/** The user's font slots must reach the root as live CSS variables: the
 *  non-inline @theme tokens resolve through them, so a settings change
 *  repaints chrome and prose without a reload. The emoji mode leads every
 *  stack with the bundled family at apply time, never in the stored prefs. */

import { describe, expect, it } from "vitest";
import { applyFonts } from "./fonts";

const STACKS = {
  sans: '"Sarasa UI CL", "Geist Variable", sans-serif',
  mono: "ui-monospace, monospace",
  serif: "ui-serif, serif",
  latex: "KaTeX_Main, serif",
} as const;

const SLOTS = ["sans", "mono", "serif", "latex"] as const;

describe("applyFonts", () => {
  it("writes every slot to the root untouched in system mode", () => {
    applyFonts({ ...STACKS, emoji: "system" });
    const style = document.documentElement.style;
    for (const slot of SLOTS)
      expect(style.getPropertyValue(`--font-${slot}`)).toBe(STACKS[slot]);
    expect(document.documentElement.dataset.emojiMode).toBe("system");
  });

  it("leads every stack with the emoji family without mutating the prefs", () => {
    const fonts = { ...STACKS, emoji: "twemoji" as const };
    applyFonts(fonts);
    const style = document.documentElement.style;
    for (const slot of SLOTS)
      expect(style.getPropertyValue(`--font-${slot}`)).toBe(
        `"Twemoji Clean", ${STACKS[slot]}`,
      );
    expect(document.documentElement.dataset.emojiMode).toBe("twemoji");
    expect(fonts.sans).toBe(STACKS.sans);
    expect(fonts.emoji).toBe("twemoji");
  });
});
