// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(() => Promise.resolve()),
}));

import {
  inSameMessageProse,
  isEditableTarget,
  isMessageProseTarget,
  isProseSelection,
  isQuotePillTarget,
  linkAnchorOf,
  linkMenuUrls,
  markdownLink,
  messageIdOfNode,
  nextEnabledIndex,
  quoteDisplayText,
  wordBoundsInText,
} from "./quote";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("quoteDisplayText", () => {
  it("removes markdown syntax and link targets while collapsing newlines to spaces", () => {
    const markdown =
      "## 标题 **加粗**\n\n> 第二行有 [官方文档](https://example.com) 和 `code`。";
    expect(quoteDisplayText(markdown)).toBe(
      "标题 加粗 第二行有 官方文档 和 code。",
    );
  });

  it("separates paragraphs with a single space without adding spaces before punctuation", () => {
    expect(
      quoteDisplayText(
        "第一段有 [链接](https://example.com)。\n\n第二段 `code` 结束。",
      ),
    ).toBe("第一段有 链接。 第二段 code 结束。");
  });

  it("keeps literal underscores in code/identifiers and math source without delimiters", () => {
    expect(quoteDisplayText("调用 `snake_case_fn()` 计算 $x^2$")).toBe(
      "调用 snake_case_fn() 计算 x^2",
    );
  });

  it("turns a markdown link quote into its plain label", () => {
    expect(
      quoteDisplayText(markdownLink("链接文字", "https://example.com")),
    ).toBe("链接文字");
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

describe("linkAnchorOf and linkMenuUrls", () => {
  const BASE = "https://tauri.localhost/";

  it("resolves external http links for Open Link, Copy Link, text Copy and Quote", () => {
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

  it("skips fragment-only links and editable targets for the link menu", () => {
    document.body.innerHTML =
      '<a id="frag" href="#section">jump</a><input id="in" />';
    expect(linkAnchorOf(document.getElementById("frag"))).toBeNull();
    expect(linkAnchorOf(null)).toBeNull();
  });

  it("supports SVG xlink:href anchors", () => {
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

  it("distinguishes editable fields from prose and pill targets", () => {
    document.body.innerHTML =
      '<div data-slot="aui_assistant-message-content" id="m1"><p id="p">text</p><input id="in" /></div><div data-slot="aui_assistant-message-content"><p id="p2">two</p></div><button id="b">chrome</button><button data-slot="aui_app-selection-quote" id="pill">Quote</button>';
    expect(isEditableTarget(document.getElementById("in"))).toBe(true);
    expect(isMessageProseTarget(document.getElementById("p"))).toBe(true);
    expect(isEditableTarget(document.getElementById("p"))).toBe(false);
    expect(isEditableTarget(document.getElementById("b"))).toBe(false);
    expect(isMessageProseTarget(document.getElementById("b"))).toBe(false);
    expect(isQuotePillTarget(document.getElementById("pill"))).toBe(true);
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

describe("isProseSelection and messageIdOfNode", () => {
  it("requires both selection endpoints in the same message prose block and finds data-message-id", () => {
    document.body.innerHTML = `
      <div data-message-id="msg-a"><div data-slot="aui_assistant-message-content" id="m1"><p id="p1">one</p><p id="p2">two</p></div></div>
      <div data-message-id="msg-b"><div data-slot="aui_assistant-message-content" id="m2"><p id="p3">three</p></div></div>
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
    expect(messageIdOfNode(p1?.firstChild ?? null)).toBe("msg-a");
    expect(messageIdOfNode(document.getElementById("b"))).toBe("");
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
