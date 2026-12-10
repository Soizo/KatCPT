import { describe, expect, it } from "vitest";
import type { ModelMessage } from "ai";
import {
  AUTO_COMPACT_CAP,
  compactBudget,
  estimateModelTokens,
  estimateTextTokens,
} from "./token-budget";

describe("auto compact budget", () => {
  it("caps a huge model window and leaves room below a small one", () => {
    expect(compactBudget(1_048_576)).toBe(AUTO_COMPACT_CAP);
    expect(compactBudget(undefined)).toBe(AUTO_COMPACT_CAP);
    expect(compactBudget(64_000)).toBe(48_000);
    expect(compactBudget(32_000)).toBe(32_000);
  });
});

describe("token estimates", () => {
  it("counts CJK near one token per character, Latin near one per 3.5", () => {
    expect(estimateTextTokens("你好世界")).toBe(4);
    expect(estimateTextTokens("abcd")).toBe(2);
    expect(estimateTextTokens("你好abcdefg")).toBe(4);
  });

  it("sums string content and text/reasoning parts, JSON-encoding others", () => {
    const asMessages = (content: unknown) =>
      [{ role: "user", content }] as unknown as ModelMessage[];
    expect(estimateModelTokens(asMessages("abcd"))).toBe(2);
    expect(
      estimateModelTokens(asMessages([{ type: "text", text: "你好" }])),
    ).toBe(2);
    expect(
      estimateModelTokens(
        asMessages([
          { type: "text", text: "你好" },
          { type: "reasoning", text: "abcd" },
        ]),
      ),
    ).toBe(4);
    // A non-text part is JSON-encoded, so it adds tokens beyond the text part.
    expect(
      estimateModelTokens(
        asMessages([
          { type: "text", text: "你好" },
          { type: "image", image: "data:x" },
        ]),
      ),
    ).toBeGreaterThan(2);
  });
});
