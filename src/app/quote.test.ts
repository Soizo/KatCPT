// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(() => Promise.resolve()),
}));

import {
  formatQuoteAppend,
  inSameMessageProse,
  isEditableTarget,
  isMessageProseTarget,
  isProseSelection,
  linkAnchorOf,
  linkMenuUrls,
  markdownLink,
  nextEnabledIndex,
  shouldOpenQuoteMenu,
  visibleSelectionRect,
  wordBoundsInText,
} from "./quote";

afterEach(() => {
  document.body.innerHTML = "";
});

const rect = (
  left: number,
  top: number,
  width: number,
  height: number,
): { top: number; bottom: number; left: number; right: number } => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});

describe("formatQuoteAppend", () => {
  it("writes a blockquote into an empty draft with a closing blank line", () => {
    const next = formatQuoteAppend("", "hello\nworld");
    expect(next).toBe("> hello\n> world\n\n");
    // Two empty trailing paragraphs: root.selectEnd() lands in the last one,
    // so the next typed line sits outside the blockquote.
    expect(next.split("\n")).toEqual(["> hello", "> world", "", ""]);
  });

  it("separates an existing draft with exactly one blank line", () => {
    expect(formatQuoteAppend("my draft\n\n", "quoted")).toBe(
      "my draft\n\n> quoted\n\n",
    );
  });

  it("keeps leading indentation and interior blanks, strips outer blank lines, and normalizes CRLF", () => {
    expect(
      formatQuoteAppend(
        "",
        "\r\n  const a = 1;\r\n\r\n  const b = 2;\r\n   \r\n",
      ),
    ).toBe(">   const a = 1;\n>\n>   const b = 2;\n\n");
  });

  it("leaves the draft untouched for whitespace-only selections", () => {
    expect(formatQuoteAppend("keep me", " \n\t ")).toBe("keep me");
  });
});

describe("shouldOpenQuoteMenu", () => {
  it("opens for selected prose inside an assistant message", () => {
    document.body.innerHTML =
      '<div data-slot="aui_assistant-message-content"><p id="p">hello world</p></div>';
    const target = document.getElementById("p");
    expect(shouldOpenQuoteMenu(target, "hello")).toBe(true);
  });

  it("opens for user message bubbles (.aui-user-message-content)", () => {
    document.body.innerHTML =
      '<div class="aui-user-message-content"><span id="u">my prompt</span></div>';
    expect(shouldOpenQuoteMenu(document.getElementById("u"), "prompt")).toBe(
      true,
    );
  });

  it("stays out of link right-clicks even when link text is selected", () => {
    document.body.innerHTML =
      '<div data-slot="aui_assistant-message-content"><p id="p">see <a id="a" href="https://example.com">link text</a></p></div>';
    expect(shouldOpenQuoteMenu(document.getElementById("a"), "link text")).toBe(
      false,
    );
    expect(
      shouldOpenQuoteMenu(document.getElementById("p"), "see link text"),
    ).toBe(true);
  });

  it("stays out of editable fields, unselected text, and non-message regions", () => {
    document.body.innerHTML =
      '<textarea id="t"></textarea><div data-slot="aui_assistant-message-content"><input id="in" type="text" /></div><div data-slot="aui_composer-input"><span id="c">draft</span></div>';
    expect(shouldOpenQuoteMenu(document.getElementById("t"), "abc")).toBe(
      false,
    );
    expect(shouldOpenQuoteMenu(document.getElementById("in"), "abc")).toBe(
      false,
    );
    expect(shouldOpenQuoteMenu(document.getElementById("c"), "draft")).toBe(
      false,
    );
    expect(shouldOpenQuoteMenu(document.getElementById("t"), "")).toBe(false);
    expect(shouldOpenQuoteMenu(null, "abc")).toBe(false);
  });
});

describe("linkAnchorOf and linkMenuUrls", () => {
  const BASE = "https://tauri.localhost/";

  it("resolves external http links for Open Link and Copy Link", () => {
    document.body.innerHTML =
      '<p><a id="a" href="https://example.com/path?q=1">docs</a></p>';
    const anchor = linkAnchorOf(document.getElementById("a"));
    expect(anchor).not.toBeNull();
    expect(anchor && linkMenuUrls(anchor, BASE)).toEqual({
      text: "docs",
      copyUrl: "https://example.com/path?q=1",
      openUrl: "https://example.com/path?q=1",
    });
  });

  it("keeps Copy Link but disables Open Link for non-http or relative app URLs", () => {
    document.body.innerHTML =
      '<a id="mail" href="mailto:hi@example.com">mail</a><a id="rel" href="/local">rel</a>';
    const mail = document.getElementById("mail");
    const rel = document.getElementById("rel");
    expect(mail && linkMenuUrls(mail, BASE)).toEqual({
      text: "mail",
      copyUrl: "mailto:hi@example.com",
    });
    expect(rel && linkMenuUrls(rel, BASE)).toEqual({
      text: "rel",
      copyUrl: "https://tauri.localhost/local",
    });
  });

  it("falls back to native menu for fragment-only links and editable targets", () => {
    document.body.innerHTML =
      '<a id="frag" href="#section">jump</a><input id="in" />';
    expect(linkAnchorOf(document.getElementById("frag"))).toBeNull();
    expect(linkAnchorOf(null)).toBeNull();
  });

  it("supports SVG xlink:href anchors without touching their href.baseVal", () => {
    document.body.innerHTML =
      '<svg><a id="svg-a" xlink:href="https://example.com/diagram">node</a></svg>';
    const anchor = linkAnchorOf(document.getElementById("svg-a"));
    expect(anchor && linkMenuUrls(anchor, BASE)).toEqual({
      text: "node",
      copyUrl: "https://example.com/diagram",
      openUrl: "https://example.com/diagram",
    });
  });

  it("collapses whitespace in link text and falls back to URL when text is empty", () => {
    document.body.innerHTML =
      '<a id="a" href="https://example.com">  hello\n   world </a><a id="img" href="https://example.com/i"><img alt="pic" /></a>';
    const a = document.getElementById("a");
    const img = document.getElementById("img");
    expect(a && linkMenuUrls(a, BASE)?.text).toBe("hello world");
    expect(img && linkMenuUrls(img, BASE)?.text).toBe("https://example.com/i");
  });
});

describe("markdownLink", () => {
  it("formats plain markdown links and escapes labels / special destinations", () => {
    expect(markdownLink("官方文档", "https://example.com")).toBe(
      "[官方文档](https://example.com)",
    );
    expect(markdownLink("see [1] \\ ref", "https://example.com/a(b)")).toBe(
      "[see \\[1\\] \\\\ ref](<https://example.com/a(b)>)",
    );
  });
});

describe("wordBoundsInText and target guards", () => {
  it("expands around a character offset and selects the preceding word on trailing space", () => {
    expect(wordBoundsInText("hello world", 1)).toEqual({ start: 0, end: 5 });
    expect(wordBoundsInText("hello world", 5)).toEqual({ start: 0, end: 5 });
    expect(wordBoundsInText("hello", 5)).toEqual({ start: 0, end: 5 });
    expect(wordBoundsInText("hello world", 6)).toEqual({ start: 6, end: 11 });
  });

  it("returns null inside blank runs and empty text", () => {
    expect(wordBoundsInText("a   b", 2)).toBeNull();
    expect(wordBoundsInText("", 0)).toBeNull();
  });

  it("distinguishes editable fields from prose targets and matches prose scope", () => {
    document.body.innerHTML =
      '<div data-slot="aui_assistant-message-content" id="m1"><p id="p">text</p><input id="in" /></div><div data-slot="aui_assistant-message-content"><p id="p2">two</p></div><button id="b">chrome</button>';
    expect(isEditableTarget(document.getElementById("in"))).toBe(true);
    expect(isMessageProseTarget(document.getElementById("p"))).toBe(true);
    expect(isEditableTarget(document.getElementById("p"))).toBe(false);
    expect(isEditableTarget(document.getElementById("b"))).toBe(false);
    expect(isMessageProseTarget(document.getElementById("b"))).toBe(false);
    expect(
      inSameMessageProse(
        document.getElementById("m1"),
        document.getElementById("p")?.firstChild ?? null,
      ),
    ).toBe(true);
    expect(
      inSameMessageProse(
        document.getElementById("p"),
        document.getElementById("p2"),
      ),
    ).toBe(false);
  });
});

describe("nextEnabledIndex", () => {
  it("starts from top on ArrowDown and bottom on ArrowUp when nothing is highlighted", () => {
    expect(nextEnabledIndex([false, false], null, 1)).toBe(0);
    expect(nextEnabledIndex([false, false], null, -1)).toBe(1);
  });

  it("wraps around and skips disabled entries", () => {
    expect(nextEnabledIndex([true, false], null, 1)).toBe(1);
    expect(nextEnabledIndex([true, false], 1, 1)).toBe(1);
    expect(nextEnabledIndex([true, false], 0, -1)).toBe(1);
    expect(nextEnabledIndex([true, true], 0, 1)).toBeNull();
  });
});

describe("isProseSelection", () => {
  it("requires both selection endpoints in the same message prose block", () => {
    document.body.innerHTML = `
      <div data-slot="aui_assistant-message-content" id="m1"><p id="p1">one</p><p id="p2">two</p></div>
      <div data-slot="aui_assistant-message-content" id="m2"><p id="p3">three</p></div>
    `;
    const p1 = document.getElementById("p1");
    const p2 = document.getElementById("p2");
    const p3 = document.getElementById("p3");
    expect(
      isProseSelection(p1?.firstChild ?? null, p2?.firstChild ?? null),
    ).toBe(true);
    expect(
      isProseSelection(p1?.firstChild ?? null, p3?.firstChild ?? null),
    ).toBe(false);
    expect(isProseSelection(null, p2?.firstChild ?? null)).toBe(false);
  });
});

describe("visibleSelectionRect", () => {
  const bounds = { top: 50, bottom: 400, left: 100, right: 600 };

  it("intersects a partly scrolled selection with the visible viewport", () => {
    expect(visibleSelectionRect(rect(200, -100, 300, 200), bounds)).toEqual({
      x: 200,
      y: 50,
      left: 200,
      top: 50,
      right: 500,
      bottom: 100,
      width: 300,
      height: 50,
    });
  });

  it("returns null when the selection is entirely outside the viewport", () => {
    expect(visibleSelectionRect(rect(200, -100, 300, 40), bounds)).toBeNull();
    expect(visibleSelectionRect(rect(20, 100, 50, 40), bounds)).toBeNull();
  });
});
