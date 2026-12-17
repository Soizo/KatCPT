// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";

import { splitHighlight } from "./thread-list.aui";

describe("splitHighlight", () => {
  it("keeps the text in one plain run without a query or a hit", () => {
    expect(splitHighlight("Refactor parser", "")).toEqual([
      { text: "Refactor parser", match: false },
    ]);
    expect(splitHighlight("Refactor parser", "zoom")).toEqual([
      { text: "Refactor parser", match: false },
    ]);
  });

  it("marks every case-insensitive hit and the runs between them", () => {
    expect(splitHighlight("Fix the FIXME line", "fix")).toEqual([
      { text: "Fix", match: true },
      { text: " the ", match: false },
      { text: "FIX", match: true },
      { text: "ME line", match: false },
    ]);
  });

  it("handles hits at both ends and back-to-back hits", () => {
    expect(splitHighlight("abab", "ab")).toEqual([
      { text: "ab", match: true },
      { text: "ab", match: true },
    ]);
    expect(splitHighlight("one", "one")).toEqual([
      { text: "one", match: true },
    ]);
  });
});
