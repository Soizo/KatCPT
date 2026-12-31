// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { findQuoteSpans, matchOffsets, rangesForText } from "./find-highlight";

afterEach(() => {
  document.body.innerHTML = "";
});

const mount = (html: string): HTMLElement => {
  document.body.innerHTML = `<div id="root">${html}</div>`;
  return document.getElementById("root") as HTMLElement;
};

const coveredText = (ranges: Range[]): string =>
  ranges
    .map((range) => {
      const content = range.endContainer.textContent ?? "";
      return content.slice(range.startOffset, range.endOffset);
    })
    .join("");

describe("matchOffsets", () => {
  it("finds case-insensitive, non-overlapping occurrences", () => {
    expect(matchOffsets("the cat sat on the mat", "the")).toEqual([0, 15]);
    expect(matchOffsets("Alpha alpha ALPHA", "alpha")).toEqual([0, 6, 12]);
    expect(matchOffsets("aaa", "aa")).toEqual([0]);
  });

  it("returns nothing for an empty needle or no match", () => {
    expect(matchOffsets("anything", "")).toEqual([]);
    expect(matchOffsets("anything", "zzz")).toEqual([]);
    expect(matchOffsets("", "x")).toEqual([]);
  });
});

describe("findQuoteSpans", () => {
  it("falls back to collapsed whitespace runs mapped back to raw spans", () => {
    expect(findQuoteSpans("alpha\n\nbeta", "alpha beta")).toEqual([
      { start: 0, end: 11 },
    ]);
  });
});

describe("rangesForText", () => {
  it("matches quoted text across inline element boundaries", () => {
    const root = mount("<p>hello <strong>bold</strong> world</p>");
    const ranges = rangesForText(root, "bold world");
    expect(coveredText(ranges)).toBe("bold world");
  });

  it("skips non-selectable quote cards so locating never highlights the quote itself", () => {
    const root = mount(
      '<div data-aui-quote-selectable="false">special phrase</div><p id="prose">before special phrase after</p>',
    );
    const ranges = rangesForText(root, "special phrase");
    expect(ranges).toHaveLength(1);
    expect(coveredText(ranges)).toBe("special phrase");
    expect(ranges[0]?.endContainer.parentElement?.id).toBe("prose");
  });

  it("matches quotes spanning multiple paragraphs with different newline widths", () => {
    const root = mount("<p>alpha</p><p>beta</p>");
    const ranges = rangesForText(root, "alpha\n\nbeta");
    expect(coveredText(ranges)).toBe("alphabeta");
    expect(ranges.map((r) => r.toString())).toEqual(
      expect.arrayContaining(["alpha", "beta"]),
    );
  });
});
