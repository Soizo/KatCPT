// @vitest-environment happy-dom

/** The user's font slots must reach the root as live CSS variables: the
 *  non-inline @theme tokens resolve through them, so a settings change
 *  repaints chrome and prose without a reload. Twemoji mode leads with the
 *  bundled family and drops system UI keywords that hijack FE0F clusters at
 *  apply time, never in the stored prefs; system mode keeps stacks verbatim. */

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
  });

  it("leads with Twemoji and strips system UI keywords without mutating prefs", () => {
    const fonts = {
      ...STACKS,
      mono: '"Maple Mono NF CN", ui-monospace, SFMono-Regular, monospace',
      sans: "system-ui, 'ui-sans-serif', sans-serif",
      emoji: "twemoji" as const,
    };
    applyFonts(fonts);
    const style = document.documentElement.style;
    expect(style.getPropertyValue("--font-sans")).toBe(
      '"Twemoji Clean", sans-serif',
    );
    expect(style.getPropertyValue("--font-mono")).toBe(
      '"Twemoji Clean", "Maple Mono NF CN", SFMono-Regular, monospace',
    );
    expect(style.getPropertyValue("--font-serif")).toBe(
      '"Twemoji Clean", serif',
    );
    expect(style.getPropertyValue("--font-latex")).toBe(
      '"Twemoji Clean", KaTeX_Main, serif',
    );
    expect(fonts.mono).toBe(
      '"Maple Mono NF CN", ui-monospace, SFMono-Regular, monospace',
    );
    expect(fonts.sans).toBe("system-ui, 'ui-sans-serif', sans-serif");
    expect(fonts.emoji).toBe("twemoji");
  });

  it("falls back to a generic family if a stack holds only system UI keywords", () => {
    applyFonts({ ...STACKS, mono: "system-ui", emoji: "twemoji" });
    expect(document.documentElement.style.getPropertyValue("--font-mono")).toBe(
      '"Twemoji Clean", sans-serif',
    );
  });
});
