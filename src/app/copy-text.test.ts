// @vitest-environment happy-dom

/** Selection copy fidelity: emoji images restore to their characters and
 *  block boundaries become newlines, so text/plain keeps what the person
 *  selected. Without emoji images the native selection text stays
 *  authoritative. */

import { afterEach, describe, expect, it } from "vitest";
import { fragmentText, selectionText, syncEmojiSelection } from "./copy-text";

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

describe("syncEmojiSelection", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    window.getSelection()?.removeAllRanges();
  });

  const wrappedImg = (char: string): HTMLElement => {
    const img = emojiImg(char);
    img.classList.add("aui-emoji");
    const wrap = el("span", img);
    wrap.classList.add("aui-emoji-wrap");
    return wrap;
  };

  /** A live selection over the paragraph's child offsets. */
  const select = (from: [Node, number], to: [Node, number]) => {
    const range = document.createRange();
    range.setStart(...from);
    range.setEnd(...to);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    return selection;
  };

  it("marks the wrapper while the selection spans the image", () => {
    const wrap = wrappedImg("😂");
    const p = el("p", "123", wrap, "456");
    document.body.append(p);
    const marked = new Set<HTMLElement>();
    const selection = select([p.childNodes[0], 0], [p.childNodes[2], 3]);
    syncEmojiSelection(selection, marked);
    expect(wrap.classList.contains("aui-emoji-selected")).toBe(true);
    // Selecting the image alone marks it too.
    syncEmojiSelection(select([p, 1], [p, 2]), marked);
    expect(wrap.classList.contains("aui-emoji-selected")).toBe(true);
    // A collapsed selection clears the bar.
    selection.removeAllRanges();
    syncEmojiSelection(selection, marked);
    expect(wrap.classList.contains("aui-emoji-selected")).toBe(false);
    expect(marked.size).toBe(0);
  });

  it("never marks an image the selection only touches at its boundary", () => {
    const wrap = wrappedImg("😂");
    const p = el("p", "123", wrap, "456");
    document.body.append(p);
    const marked = new Set<HTMLElement>();
    // "123" ends right before the image; "456" starts right after it.
    syncEmojiSelection(
      select([p.childNodes[0], 0], [p.childNodes[0], 3]),
      marked,
    );
    expect(wrap.classList.contains("aui-emoji-selected")).toBe(false);
    syncEmojiSelection(
      select([p.childNodes[2], 0], [p.childNodes[2], 3]),
      marked,
    );
    expect(wrap.classList.contains("aui-emoji-selected")).toBe(false);
    expect(marked.size).toBe(0);
  });
});
