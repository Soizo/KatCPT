/* Wrap emoji in their own element so the emoji font never joins the text run.
   A COLR emoji font in a run makes WebKit paint the following text with the
   emoji's palette color (webkit.org/b/281739), which also strands that text on
   the old theme color after a repaint. Scoping the font to the glyph avoids it
   and still honors the user's emoji slot. */

type HastNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};
type HastElement = HastNode & { tagName: string; children: HastNode[] };

// Whole emoji sequences: flags, pictographs with modifiers, ZWJ chains, keycaps.
const EMOJI =
  /(\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:\uFE0F|\u20E3|\u200D\p{Extended_Pictographic}|\p{Emoji_Modifier})*)/gu;

const SKIP = new Set(["code", "pre", "kbd", "samp"]);

const split = (value: string): HastNode[] => {
  const parts: HastNode[] = [];
  let last = 0;
  for (const match of value.matchAll(EMOJI)) {
    const at = match.index ?? 0;
    if (at > last) parts.push({ type: "text", value: value.slice(last, at) });
    parts.push({
      type: "element",
      tagName: "span",
      properties: { className: ["aui-emoji"] },
      children: [{ type: "text", value: match[0] }],
    });
    last = at + match[0].length;
  }
  if (!parts.length) return [{ type: "text", value }];
  if (last < value.length)
    parts.push({ type: "text", value: value.slice(last) });
  return parts;
};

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
