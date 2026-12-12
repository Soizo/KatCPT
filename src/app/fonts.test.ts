// @vitest-environment happy-dom

/** The user's font slots must reach the root as live CSS variables: the
 *  non-inline @theme tokens resolve through them, so a settings change
 *  repaints chrome and prose without a reload. */

import { describe, expect, it } from "vitest";
import { applyFonts } from "./fonts";

describe("applyFonts", () => {
  it("writes every slot to the root", () => {
    applyFonts({
      sans: '"Sarasa UI CL", "Geist Variable", sans-serif',
      mono: "ui-monospace, monospace",
      serif: "ui-serif, serif",
      latex: "KaTeX_Main, serif",
    });
    const style = document.documentElement.style;
    expect(style.getPropertyValue("--font-sans")).toBe(
      '"Sarasa UI CL", "Geist Variable", sans-serif',
    );
    expect(style.getPropertyValue("--font-mono")).toBe(
      "ui-monospace, monospace",
    );
    expect(style.getPropertyValue("--font-serif")).toBe("ui-serif, serif");
    expect(style.getPropertyValue("--font-latex")).toBe("KaTeX_Main, serif");
  });
});
