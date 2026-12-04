/** `$$…$$` is display math wherever it appears. remark-math only treats the
 * block form (delimiters on their own lines) as display; a single-line
 * `$$x$$` would otherwise become inline math. This splits it out of its
 * paragraph so rehype-katex renders it with display mode. */

import type { Element } from "hast";
import type { Literal, Paragraph, Root, RootContent } from "mdast";
import { visit } from "unist-util-visit";
import type { VFile } from "vfile";

/** mdast-util-math augments PhrasingContent, but its node type is not part of
 * the core mdast exports. */
type InlineMath = Literal & { type: "inlineMath"; value: string };

/** The block form's parser output: a `pre` around the display-mode code that
 * rehype-katex renders. A math node without this data would reach the HAST as
 * raw TeX text. */
const displayMath = (value: string): RootContent => {
  const code: Element = {
    type: "element",
    tagName: "code",
    properties: { className: ["language-math", "math-display"] },
    children: [{ type: "text", value }],
  };
  return {
    type: "math",
    value,
    data: { hName: "pre", hChildren: [code] },
  };
};

const startsWithDoubleDollar = (node: InlineMath, file: VFile): boolean => {
  const start = node.position?.start.offset;
  return (
    typeof start === "number" &&
    String(file.value).slice(start, start + 2) === "$$"
  );
};

/** True when the paragraph has no visible text, only whitespace. */
const isBlank = (children: Paragraph["children"]): boolean =>
  children.every((child) => child.type === "text" && child.value.trim() === "");

export const remarkDisplayMath =
  () =>
  (tree: Root, file: VFile): undefined => {
    visit(tree, "paragraph", (node, index, parent) => {
      if (index === undefined || !parent) return;
      if (
        !node.children.some(
          (child) =>
            child.type === "inlineMath" && startsWithDoubleDollar(child, file),
        )
      )
        return;

      const parts: RootContent[] = [];
      let run: Paragraph["children"] = [];
      const flush = () => {
        if (run.length > 0 && !isBlank(run))
          parts.push({ type: "paragraph", children: run });
        run = [];
      };

      for (const child of node.children) {
        if (
          child.type === "inlineMath" &&
          startsWithDoubleDollar(child, file)
        ) {
          flush();
          parts.push(displayMath(child.value));
        } else {
          run.push(child);
        }
      }
      flush();

      parent.children.splice(index, 1, ...parts);
    });
  };
