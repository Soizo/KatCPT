// @vitest-environment happy-dom

/** Font slots per emoji mode: Twemoji renders images so fields and fallback
 *  characters use the platform font; system names it directly; custom keeps
 *  the legacy WebKit rules (the emoji stack loses the platform font behind a
 *  custom family, and text fields get a stack where the custom font leads). */

import { describe, expect, it } from "vitest";
import { applyFonts, fontStacks } from "./fonts";
import type { EmojiMode } from "./emoji-mode";

const fonts = (mode: EmojiMode, stack: string) => ({
  sans: '"Sarasa UI CL", "Geist Variable", sans-serif',
  mono: "ui-monospace, monospace",
  serif: "ui-serif, serif",
  latex: "KaTeX_Main, serif",
  emoji: { mode, stack },
});

const PLATFORM_STACK =
  '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji"';

describe("fontStacks", () => {
  it("twemoji mode leaves characters to the platform font", () => {
    const stacks = fontStacks(
      fonts("twemoji", PLATFORM_STACK),
      "Apple Color Emoji",
    );
    expect(stacks.emoji).toBe("Apple Color Emoji");
    expect(stacks.field).toBe('"Sarasa UI CL", "Geist Variable", sans-serif');
  });

  it("system mode names the platform font for spans and fields", () => {
    const stacks = fontStacks(
      fonts("system", PLATFORM_STACK),
      "Apple Color Emoji",
    );
    expect(stacks.emoji).toBe("Apple Color Emoji");
    expect(stacks.field).toBe(
      '"Sarasa UI CL", "Geist Variable", sans-serif, Apple Color Emoji',
    );
  });

  it("keeps the platform font when it leads a custom stack", () => {
    const stacks = fontStacks(
      fonts("font", PLATFORM_STACK),
      "Apple Color Emoji",
    );
    expect(stacks.emoji).toBe(PLATFORM_STACK);
    expect(stacks.field).toBe(
      `"Sarasa UI CL", "Geist Variable", sans-serif, ${PLATFORM_STACK}`,
    );
  });

  it("drops the platform font behind a custom emoji family", () => {
    const stacks = fontStacks(
      fonts("font", '"Twemoji Clean", "Apple Color Emoji", "Noto Color Emoji"'),
      "Apple Color Emoji",
    );
    expect(stacks.emoji).toBe('"Twemoji Clean", "Noto Color Emoji"');
    expect(stacks.field).toBe(
      '"Twemoji Clean", "Sarasa UI CL", "Geist Variable", sans-serif',
    );
  });

  it("leaves a custom stack without the platform font alone", () => {
    const stacks = fontStacks(
      fonts("font", '"Twemoji", "Twemoji Clean"'),
      "Apple Color Emoji",
    );
    expect(stacks.emoji).toBe('"Twemoji", "Twemoji Clean"');
    expect(stacks.field).toBe(
      '"Twemoji", "Sarasa UI CL", "Geist Variable", sans-serif',
    );
  });

  it("matches the platform family case-insensitively", () => {
    expect(
      fontStacks(
        fonts("font", "Twemoji, apple color emoji"),
        "Apple Color Emoji",
      ).emoji,
    ).toBe("Twemoji");
  });

  it("falls back to the sans stack for an empty custom slot", () => {
    const stacks = fontStacks(fonts("font", ""), "Apple Color Emoji");
    expect(stacks.field).toBe('"Sarasa UI CL", "Geist Variable", sans-serif');
  });
});

describe("applyFonts", () => {
  it("writes every slot and the field stack to the root", () => {
    applyFonts(fonts("font", '"Twemoji", "Apple Color Emoji"'));
    const style = document.documentElement.style;
    expect(style.getPropertyValue("--font-sans")).toBe(
      '"Sarasa UI CL", "Geist Variable", sans-serif',
    );
    expect(style.getPropertyValue("--font-emoji")).toContain("Twemoji");
    expect(style.getPropertyValue("--font-field")).toContain('"Twemoji",');
    expect(document.documentElement.dataset.emojiMode).toBe("font");
  });
});
