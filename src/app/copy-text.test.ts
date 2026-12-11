// @vitest-environment happy-dom

/** Selection copy fidelity: emoji images restore to their characters and
 *  block boundaries become newlines, so text/plain keeps what the person
 *  selected. Non-selectable chrome (buttons, chips) stays out of the copy
 *  exactly as the native selection skips it, without stray newlines.
 *  Without emoji images the native selection text stays authoritative. */

import { afterEach, describe, expect, it, vi } from "vitest";
import { selectionText, syncEmojiSelection } from "./copy-text";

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

/** A live selection between two boundary points. */
const select = (from: [Node, number], to: [Node, number]): Selection => {
  const range = document.createRange();
  range.setStart(...from);
  range.setEnd(...to);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  return selection;
};

afterEach(() => {
  document.body.innerHTML = "";
  window.getSelection()?.removeAllRanges();
});

describe("selectionText", () => {
  it("restores emoji images to their characters inline", () => {
    const p = el("p", "你好 ", emojiImg("😂"), " 世界");
    document.body.append(p);
    const selection = select([p, 0], [p, 3]);
    expect(selectionText(selection, "你好  世界")).toBe("你好 😂 世界");
  });

  it("turns block boundaries and br into newlines", () => {
    const div = el("div", el("p", "第一段", emojiImg("😂")), el("p", "第二段"));
    document.body.append(div);
    expect(selectionText(select([div, 0], [div, 2]), "x")).toBe(
      "第一段😂\n第二段",
    );
    const p = el("p", "a", document.createElement("br"), "b", emojiImg("😂"));
    document.body.append(p);
    expect(selectionText(select([p, 0], [p, 4]), "x")).toBe("a\nb😂");
  });

  it("keeps inline spans seamless and ignores foreign images", () => {
    const p = el(
      "p",
      "a",
      el("span", "b"),
      document.createElement("img"),
      emojiImg("😂"),
    );
    document.body.append(p);
    expect(selectionText(select([p, 0], [p, 4]), "x")).toBe("ab😂");
  });

  it("keeps the native text when no emoji image is selected", () => {
    const fragment = fragmentOf(el("p", "plain"));
    expect(selectionText(fakeSelection(fragment), "native")).toBe("native");
  });

  it("trims the container's trailing newline for multi-block selections", () => {
    const div = el("div", el("p", "第一段"), el("p", "第二段", emojiImg("😂")));
    document.body.append(div);
    expect(selectionText(select([div, 0], [div, 2]), "x")).toBe(
      "第一段\n第二段😂",
    );
  });

  it("skips non-selectable chrome without stray newlines", () => {
    // A triple-click can span the bubble and the action bar beside it; the
    // bar's labels must not leak into the copy, nor its block newlines.
    const bar = el("div", el("button", "Copy"), el("button", "Edit"));
    bar.style.userSelect = "none";
    const bubble = el("div", "jhjbu", emojiImg("😍"));
    const wrapper = el("div", bubble, bar);
    document.body.append(wrapper);
    expect(selectionText(select([wrapper, 0], [wrapper, 2]), "x")).toBe(
      "jhjbu😍",
    );
  });

  it("skips chrome when the engine reports only the prefixed property", () => {
    // WKWebView's computed style exposes -webkit-user-select only; the
    // unprefixed read is undefined there, so a select-all copy would leak
    // every chrome label if the serializer trusted it alone.
    const bar = el("div", el("button", "Copy"), el("button", "Edit"));
    const bubble = el("div", "jhjbu", emojiImg("😍"));
    const wrapper = el("div", bubble, bar);
    document.body.append(wrapper);
    const computed = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((node) =>
      node === bar
        ? ({
            userSelect: undefined,
            webkitUserSelect: "none",
          } as unknown as CSSStyleDeclaration)
        : computed(node as Element),
    );
    expect(selectionText(select([wrapper, 0], [wrapper, 2]), "x")).toBe(
      "jhjbu😍",
    );
    vi.restoreAllMocks();
  });

  it("nested blocks and empty chrome shells add no stray newlines", () => {
    // A message nests root > wrapper > bubble > p, with empty attachment and
    // branch placeholders beside it; one visual line must copy as one line.
    const bar = el("div", el("button", "Copy"), el("button", "Edit"));
    bar.style.userSelect = "none";
    const bubble = el("div", el("p", "123", emojiImg("😂"), "456"));
    const wrapper = el("div", bubble, bar);
    const root = el("div", el("div"), wrapper, el("div"));
    document.body.append(root);
    expect(selectionText(select([root, 0], [root, 3]), "x")).toBe("123😂456");
  });

  it("empty blocks contribute nothing", () => {
    const div = el(
      "div",
      el("p", "第一段"),
      el("p"),
      el("p", "第二段", emojiImg("😂")),
    );
    document.body.append(div);
    expect(selectionText(select([div, 0], [div, 3]), "x")).toBe(
      "第一段\n第二段😂",
    );
  });
});

describe("syncEmojiSelection", () => {
  const wrappedImg = (char: string): HTMLElement => {
    const img = emojiImg(char);
    img.classList.add("aui-emoji");
    const wrap = el("span", img);
    wrap.classList.add("aui-emoji-wrap");
    return wrap;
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
