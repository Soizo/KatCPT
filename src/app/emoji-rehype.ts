/* Rehype pass: wrap every emoji node in `.aui-emoji` so the emoji font only
   ever applies to the glyph and never to the prose after it. */

import { splitEmoji } from "./emoji";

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
  splitEmoji(value).map((part) =>
    part.emoji
      ? {
          type: "element",
          tagName: "span",
          properties: { className: ["aui-emoji"] },
          children: [{ type: "text", value: part.text }],
        }
      : { type: "text", value: part.text },
  );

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
