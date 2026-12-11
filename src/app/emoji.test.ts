/** Emoji segmentation: plain text stays whole, each emoji sequence becomes its
 * own part, and the parts always rebuild the input. The rehype pass pins the
 * render contract: Twemoji images carry data-char (the copy interceptor
 * restores it), other modes keep the font-isolating span. */

import { describe, expect, it } from "vitest";
import { splitEmoji } from "./emoji";
import { rehypeEmoji } from "./emoji-rehype";
import { setEmojiMode } from "./emoji-mode";

const emojiParts = (text: string) =>
  splitEmoji(text)
    .filter((part) => part.emoji)
    .map((part) => part.text);

const rejoin = (text: string) =>
  splitEmoji(text)
    .map((part) => part.text)
    .join("");

describe("splitEmoji", () => {
  it("keeps plain text in one part", () => {
    expect(splitEmoji("hello 世界")).toEqual([
      { text: "hello 世界", emoji: false },
    ]);
  });

  it("separates a glyph from the prose around it", () => {
    const text = "开头 😅 after emoji 还有文字";
    expect(emojiParts(text)).toEqual(["😅"]);
    expect(rejoin(text)).toBe(text);
  });

  it("keeps whole sequences together", () => {
    for (const sequence of ["👨‍👩‍👧‍👦", "🇯🇵", "👍🏽", "1️⃣", "#️⃣", "🏴󠁧󠁢󠁳󠁣󠁴󠁿"])
      expect(emojiParts(`a${sequence}b`)).toEqual([sequence]);
  });

  it("leaves text-presentation symbols in the prose", () => {
    expect(splitEmoji("© 2026 ™")).toEqual([
      { text: "© 2026 ™", emoji: false },
    ]);
    expect(emojiParts("©️")).toEqual(["©️"]);
  });
});

type TestNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: TestNode[];
};

const paragraph = (text: string): TestNode => ({
  type: "root",
  children: [
    {
      type: "element",
      tagName: "p",
      properties: {},
      children: [{ type: "text", value: text }],
    },
  ],
});

const emojiNodes = (tree: TestNode): TestNode[] =>
  (tree.children?.[0].children ?? []).filter((node) => node.type === "element");

describe("rehypeEmoji", () => {
  it("twemoji mode emits an image carrying the character for copy", () => {
    setEmojiMode("twemoji");
    const tree = paragraph("hi 😂");
    rehypeEmoji()(tree as never);
    const [img] = emojiNodes(tree);
    expect(img.tagName).toBe("img");
    expect(img.properties?.["data-char"]).toBe("😂");
    expect(img.properties?.alt).toBe("😂");
    expect(img.properties?.src).toBe("/twemoji/svg/1f602.svg");
  });

  it("font and system modes keep the span isolation", () => {
    for (const mode of ["font", "system"] as const) {
      setEmojiMode(mode);
      const tree = paragraph("hi 😂");
      rehypeEmoji()(tree as never);
      const [span] = emojiNodes(tree);
      expect(span.tagName).toBe("span");
      expect(span.properties?.className).toEqual(["aui-emoji"]);
      expect(span.children?.[0].value).toBe("😂");
    }
  });

  it("leaves code and math alone", () => {
    setEmojiMode("twemoji");
    const tree: TestNode = {
      type: "root",
      children: [
        {
          type: "element",
          tagName: "code",
          properties: {},
          children: [{ type: "text", value: "😂" }],
        },
      ],
    };
    rehypeEmoji()(tree as never);
    expect(tree.children?.[0].children?.[0].type).toBe("text");
  });
});
