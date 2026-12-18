import { describe, expect, it } from "vitest";
import { findSessionMatches, stepMatchIndex } from "./session-find-match";

const message = (id: string, role: string, content: unknown[], extra = {}) => ({
  id,
  role,
  content,
  metadata: { custom: {} },
  ...extra,
});

describe("findSessionMatches", () => {
  it("returns one match per message, case-insensitive across text parts", () => {
    const messages = [
      message("user", "user", [
        { type: "text", text: "Alpha alpha" },
        { type: "text", text: "more ALPHA" },
      ]),
      message("assistant", "assistant", [
        { type: "reasoning", text: "alpha in thought" },
        { type: "text", text: "the ALPHA answer" },
      ]),
      message("image", "user", [
        { type: "image", image: "data:image/png;base64,AA==" },
      ]),
      message("system", "system", [{ type: "text", text: "alpha system" }]),
      message("miss", "assistant", [{ type: "text", text: "beta" }]),
    ];

    expect(findSessionMatches(messages, "  alpha ")).toEqual([
      "user",
      "assistant",
    ]);
  });

  it("finds markdown-formatted messages through the tiered matcher", () => {
    const messages = [
      message("user", "user", [{ type: "text", text: "**哈富婆**是" }]),
      message("assistant", "assistant", [{ type: "text", text: "哈富婆是" }]),
    ];

    expect(findSessionMatches(messages, "哈富婆是")).toEqual([
      "user",
      "assistant",
    ]);
  });

  it("skips command turns and non-matching or empty queries", () => {
    const messages = [
      message(
        "command",
        "user",
        [
          { type: "data", name: "command", data: { name: "compact" } },
          { type: "text", text: "alpha args" },
        ],
        { metadata: { custom: { command: { name: "compact", args: "" } } } },
      ),
      message("plain", "assistant", [{ type: "text", text: "alpha reply" }]),
    ];

    expect(findSessionMatches(messages, "alpha")).toEqual(["plain"]);
    expect(findSessionMatches(messages, "")).toEqual([]);
    expect(findSessionMatches(messages, "   ")).toEqual([]);
  });
});

describe("stepMatchIndex", () => {
  it("wraps around in both directions", () => {
    expect(stepMatchIndex(0, 1, 3)).toBe(1);
    expect(stepMatchIndex(2, 1, 3)).toBe(0);
    expect(stepMatchIndex(0, -1, 3)).toBe(2);
    expect(stepMatchIndex(1, -1, 3)).toBe(0);
    expect(stepMatchIndex(1, 4, 3)).toBe(2);
    expect(stepMatchIndex(1, -4, 3)).toBe(0);
  });

  it("has no active match in an empty list", () => {
    expect(stepMatchIndex(0, 1, 0)).toBe(-1);
    expect(stepMatchIndex(0, -1, 0)).toBe(-1);
  });
});
