// @vitest-environment happy-dom

/** Font slots: the emoji stack loses the platform font behind a custom family
 *  (WebKit would paint every emoji with the platform font), and text fields
 *  get a stack where the custom emoji font leads. */

import { describe, expect, it } from "vitest";
import { applyFonts, fontStacks } from "./fonts";

const fonts = (emoji: string) => ({
  sans: '"Sarasa UI CL", "Geist Variable", sans-serif',
  mono: "ui-monospace, monospace",
  serif: "ui-serif, serif",
  latex: "KaTeX_Main, serif",
  emoji,
});

describe("fontStacks", () => {
  it("keeps the platform font when it leads", () => {
    const stacks = fontStacks(
      fonts('"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji"'),
      "Apple Color Emoji",
    );
    expect(stacks.emoji).toBe(
      '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji"',
    );
    expect(stacks.field).toBe(
      '"Sarasa UI CL", "Geist Variable", sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji"',
    );
  });

  it("drops the platform font behind a custom emoji family", () => {
    const stacks = fontStacks(
      fonts('"Twemoji Clean", "Apple Color Emoji", "Noto Color Emoji"'),
      "Apple Color Emoji",
    );
    expect(stacks.emoji).toBe('"Twemoji Clean", "Noto Color Emoji"');
    expect(stacks.field).toBe(
      '"Twemoji Clean", "Sarasa UI CL", "Geist Variable", sans-serif',
    );
  });

  it("leaves a custom stack without the platform font alone", () => {
    const stacks = fontStacks(
      fonts('"Twemoji", "Twemoji Clean"'),
      "Apple Color Emoji",
    );
    expect(stacks.emoji).toBe('"Twemoji", "Twemoji Clean"');
    expect(stacks.field).toBe(
      '"Twemoji", "Sarasa UI CL", "Geist Variable", sans-serif',
    );
  });

  it("matches the platform family case-insensitively", () => {
    expect(
      fontStacks(fonts("Twemoji, apple color emoji"), "Apple Color Emoji")
        .emoji,
    ).toBe("Twemoji");
  });

  it("falls back to the sans stack for an empty emoji slot", () => {
    const stacks = fontStacks(fonts(""), "Apple Color Emoji");
    expect(stacks.field).toBe('"Sarasa UI CL", "Geist Variable", sans-serif');
  });
});

describe("applyFonts", () => {
  it("writes every slot and the field stack to the root", () => {
    applyFonts(fonts('"Twemoji", "Apple Color Emoji"'));
    const style = document.documentElement.style;
    expect(style.getPropertyValue("--font-sans")).toBe(
      '"Sarasa UI CL", "Geist Variable", sans-serif',
    );
    expect(style.getPropertyValue("--font-emoji")).toContain("Twemoji");
    expect(style.getPropertyValue("--font-field")).toContain('"Twemoji",');
  });
});
