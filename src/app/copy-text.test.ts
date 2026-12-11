// @vitest-environment happy-dom

/** Selection copy fidelity: emoji images restore to their characters and
 *  block boundaries become newlines, so text/plain keeps what the person
 *  selected. Without emoji images the native selection text stays
 *  authoritative. */

import { describe, expect, it } from "vitest";
import { fragmentText, selectionText } from "./copy-text";

const el = (tag: string, ...children: (Node | string)[]): HTMLElement => {
  const node = document.createElement(tag);
  for (const child of children)
    node.append(
      typeof child === "string" ? document.createTextNode(child) : child,
    );
  return node;
};

const emojiImg = (char: string): HTMLElement => {
  const img = document.createElement("img");
  img.dataset.char = char;
  return img;
};

const fakeSelection = (fragment: DocumentFragment): Selection =>
  ({
    rangeCount: 1,
    getRangeAt: () => ({ cloneContents: () => fragment }),
  }) as unknown as Selection;

const fragmentOf = (...children: (Node | string)[]): DocumentFragment => {
  const fragment = document.createDocumentFragment();
  for (const child of children)
    fragment.append(
      typeof child === "string" ? document.createTextNode(child) : child,
    );
  return fragment;
};

describe("fragmentText", () => {
  it("restores emoji images to their characters inline", () => {
    const p = el("p", "你好 ", emojiImg("😂"), " 世界");
    expect(fragmentText(p)).toBe("你好 😂 世界\n");
  });

  it("turns block boundaries and br into newlines", () => {
    const div = el("div", el("p", "第一段"), el("p", "第二段"));
    // Each block ends a line; the container itself ends one too.
    expect(fragmentText(div)).toBe("第一段\n第二段\n\n");
    expect(fragmentText(el("p", "a", document.createElement("br"), "b"))).toBe(
      "a\nb\n",
    );
  });

  it("keeps inline spans seamless and ignores foreign images", () => {
    const p = el("p", "a", el("span", "b"), document.createElement("img"));
    expect(fragmentText(p)).toBe("ab\n");
  });
});

describe("selectionText", () => {
  it("rebuilds the text when the selection spans emoji images", () => {
    const fragment = fragmentOf(el("p", "看 ", emojiImg("🇯🇵"), " 旗"));
    expect(selectionText(fakeSelection(fragment), "看  旗")).toBe("看 🇯🇵 旗");
  });

  it("keeps the native text when no emoji image is selected", () => {
    const fragment = fragmentOf(el("p", "plain"));
    expect(selectionText(fakeSelection(fragment), "native")).toBe("native");
  });

  it("trims the container's trailing newline for multi-block selections", () => {
    const fragment = fragmentOf(
      el("p", "第一段"),
      el("p", "第二段", emojiImg("😂")),
    );
    expect(selectionText(fakeSelection(fragment), "x")).toBe(
      "第一段\n第二段😂",
    );
  });
});
