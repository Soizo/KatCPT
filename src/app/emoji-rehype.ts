/* Rehype pass: every emoji sequence gets its own element so the emoji font
   only ever applies to the glyph and never to the prose after it. In Twemoji
   mode the element is a bundled SVG image instead — no font, no COLR paint
   bugs; the markdown img renderer routes data-char images to EmojiImage. */

import { splitEmoji } from "./emoji";
import { getEmojiMode } from "./emoji-mode";
import { twemojiSrc } from "./twemoji";

type HastNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};
type HastElement = HastNode & { tagName: string; children: HastNode[] };

const SKIP = new Set(["code", "pre", "kbd", "samp"]);

const split = (value: string): HastNode[] =>
  splitEmoji(value).map((part) => {
    if (!part.emoji) return { type: "text", value: part.text };
    if (getEmojiMode() === "twemoji")
      return {
        type: "element",
        tagName: "img",
        properties: {
          src: twemojiSrc(part.text),
          alt: part.text,
          "data-char": part.text,
          className: ["aui-emoji"],
          draggable: false,
        },
        children: [],
      };
    return {
      type: "element",
      tagName: "span",
      properties: { className: ["aui-emoji"] },
      children: [{ type: "text", value: part.text }],
    };
  });

const walk = (node: HastNode): void => {
  const el = node as HastElement;
  if (el.tagName && SKIP.has(el.tagName)) return;
  // math is rehype-katex's input; leave its text alone
  if (node.type === "inlineMath" || node.type === "math") return;
  if (!node.children) return;
  const next: HastNode[] = [];
  for (const child of node.children) {
    if (child.type === "text" && typeof child.value === "string")
      next.push(...split(child.value));
    else {
      walk(child);
      next.push(child);
    }
  }
  node.children = next;
};

/** Rehype plugin: tag every emoji sequence with the emoji font slot. */
export const rehypeEmoji =
  () =>
  (tree: HastNode): void => {
    walk(tree);
  };
