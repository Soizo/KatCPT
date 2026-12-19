// @vitest-environment node

/** Read-aloud text prep: markdown stripped to prose, math spoken via SRE,
 * emoji dropped. The model path (CJK) needs a live provider and is exercised
 * manually; here a missing speech model falls back to SRE. */

import { describe, expect, it, vi } from "vitest";

vi.mock("./user-data", () => ({
  readPrefs: () => ({ services: { speech: {} } }),
}));

import { prepareSpeechText } from "./speech-text";

describe("prepareSpeechText", () => {
  it("strips markdown to speakable prose", async () => {
    const out = await prepareSpeechText(
      "# Title\n\nSome **bold** and [a link](https://x.com) and `code`.\n\n```js\nconst x = 1;\n```\n\n- item one\n- item two",
    );
    expect(out).toContain("Title");
    expect(out).toContain("bold");
    expect(out).toContain("a link");
    expect(out).toContain("code");
    expect(out).toContain("item one");
    expect(out).not.toContain("https://x.com");
    expect(out).not.toContain("**");
    expect(out).not.toContain("const x");
  });

  it("speaks inline and display math via SRE", async () => {
    const out = await prepareSpeechText(
      "The value $x^2$ here.\n\n$$\\frac{a}{b}$$\n\nEnd.",
    );
    expect(out).toContain("x squared");
    expect(out).toContain("a over b");
    expect(out).not.toContain("\\frac");
    expect(out).not.toContain("$");
  });

  it("drops emoji", async () => {
    expect(await prepareSpeechText("Hello 😀 world 🎉")).toBe("Hello world");
  });

  it("falls back to SRE for Chinese when no speech model is set", async () => {
    const out = await prepareSpeechText("公式 $x^2$ 在这里");
    expect(out).toContain("公式");
    expect(out).toContain("x squared");
  });

  it("speaks Korean math via SRE (a supported locale)", async () => {
    const out = await prepareSpeechText(
      "이것은 수학 공식에 대한 한국어 대화입니다. $x^2$ 값을 여기에서 계산합니다.",
    );
    expect(out).toContain("한국어");
    expect(out).not.toContain("$");
    expect(out).not.toContain("x^2");
  });

  it("returns empty for empty input", async () => {
    expect(await prepareSpeechText("   ")).toBe("");
  });
});
