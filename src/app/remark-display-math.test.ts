import { describe, expect, it } from "vitest";
import type { Element, Root as HastRoot } from "hast";
import type { Root } from "mdast";
import { unified } from "unified";
import { VFile } from "vfile";
import rehypeKatex from "rehype-katex";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { remarkDisplayMath } from "./remark-display-math";

const parse = (text: string): Root => {
  const processor = unified()
    .use(remarkParse)
    .use(remarkMath)
    .use(remarkDisplayMath);
  const file = new VFile(text);
  const tree = processor.parse(file);
  processor.runSync(tree, file);
  return tree as Root;
};

const toHast = (text: string): HastRoot => {
  const processor = unified()
    .use(remarkParse)
    .use(remarkMath)
    .use(remarkDisplayMath)
    .use(remarkRehype);
  const file = new VFile(text);
  const tree = processor.parse(file);
  return processor.runSync(tree, file) as HastRoot;
};

const render = (text: string): HastRoot => {
  const processor = unified()
    .use(remarkParse)
    .use(remarkMath)
    .use(remarkDisplayMath)
    .use(remarkRehype)
    .use(rehypeKatex);
  const file = new VFile(text);
  const tree = processor.parse(file);
  return processor.runSync(tree, file) as HastRoot;
};

const isDisplayKatex = (node: Element): boolean =>
  Array.isArray(node.properties.className) &&
  node.properties.className.includes("katex-display");

describe("display math", () => {
  it("turns a single-line $$…$$ paragraph into display math", () => {
    const tree = parse("$$x$$");
    expect(tree.children).toHaveLength(1);
    expect(tree.children[0]).toMatchObject({ type: "math", value: "x" });
  });

  it("splits $$…$$ out of surrounding prose", () => {
    const tree = parse("before $$x$$ after");
    expect(tree.children.map((child) => child.type)).toEqual([
      "paragraph",
      "math",
      "paragraph",
    ]);
    expect(tree.children[1]).toMatchObject({ type: "math", value: "x" });
  });

  it("leaves single-dollar math inline", () => {
    const tree = parse("before $x$ after");
    expect(tree.children[0].type).toBe("paragraph");
    expect(tree.children[0]).toMatchObject({
      children: [
        { type: "text", value: "before " },
        { type: "inlineMath", value: "x" },
        { type: "text", value: " after" },
      ],
    });
  });

  it("keeps the existing block form as display math", () => {
    const tree = parse("$$\nx\n$$");
    expect(tree.children[0]).toMatchObject({ type: "math", value: "x" });
  });

  it("splits consecutive equations out of one paragraph", () => {
    const tree = parse("first\n$$a$$\nmiddle\n$$b$$\nlast");
    expect(tree.children.map((child) => child.type)).toEqual([
      "paragraph",
      "math",
      "paragraph",
      "math",
      "paragraph",
    ]);
  });

  it("reaches the HAST as display-mode code, not raw TeX", () => {
    const hast = toHast("before $$x$$ after");
    const blocks = hast.children.filter((child) => child.type === "element");
    expect(blocks.map((block) => block.tagName)).toEqual(["p", "pre", "p"]);
    expect(blocks[1]).toEqual(
      expect.objectContaining({
        tagName: "pre",
        children: [
          expect.objectContaining({
            tagName: "code",
            properties: { className: ["language-math", "math-display"] },
          }),
        ],
      }),
    );
  });

  it("renders KaTeX in display mode", () => {
    const hast = render("before $$x$$ after");
    const display = hast.children
      .filter((child) => child.type === "element")
      .find(isDisplayKatex);
    expect(display).toBeDefined();
  });
});
