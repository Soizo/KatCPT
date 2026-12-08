import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";
import {
  AUTO_COMPACT_CAP,
  compactBudget,
  estimateModelTokens,
  estimateTextTokens,
} from "./token-budget";

describe("auto compact budget", () => {
  it("caps a huge model window at the working budget", () => {
    expect(compactBudget(1_048_576)).toBe(AUTO_COMPACT_CAP);
    expect(compactBudget(undefined)).toBe(AUTO_COMPACT_CAP);
  });

  it("leaves room below a smaller model window", () => {
    expect(compactBudget(64_000)).toBe(48_000);
    expect(compactBudget(32_000)).toBe(32_000);
  });
});

describe("token estimates", () => {
  it("counts CJK closer to one token per character", () => {
    expect(estimateTextTokens("你好世界")).toBe(4);
    expect(estimateTextTokens("hello world!")).toBe(4);
  });

  it("sums text, reasoning and structured parts", () => {
    const messages: ModelMessage[] = [
      {
        role: "assistant",
        content: [
          { type: "reasoning", text: "think" },
          { type: "text", text: "answer" },
          {
            type: "tool-call",
            toolCallId: "call-1",
            toolName: "web_search",
            input: { query: "katcpt" },
          },
        ],
      },
    ];
    expect(estimateModelTokens(messages)).toBeGreaterThan(0);
  });
});
