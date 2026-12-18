import { describe, expect, it } from "vitest";
import type { Element, Root as HastRoot } from "hast";
import type { Root } from "mdast";
import { unified } from "unified";
import { VFile } from "vfile";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import {
  markdownRehypePlugins,
  markdownRemarkPlugins,
} from "./markdown-plugins";

const parse = (text: string): Root => {
  const processor = unified().use(remarkParse).use(markdownRemarkPlugins);
  const file = new VFile(text);
  const tree = processor.parse(file);
  processor.runSync(tree, file);
  return tree as Root;
};

const toHast = (text: string): HastRoot => {
  const processor = unified()
    .use(remarkParse)
    .use(markdownRemarkPlugins)
    .use(remarkRehype);
  const file = new VFile(text);
  const tree = processor.parse(file);
  return processor.runSync(tree, file) as HastRoot;
};

const render = (text: string): HastRoot => {
  const processor = unified()
    .use(remarkParse)
    .use(markdownRemarkPlugins)
    .use(remarkRehype)
    .use(markdownRehypePlugins);
  const file = new VFile(text);
  const tree = processor.parse(file);
  return processor.runSync(tree, file) as HastRoot;
};

const isDisplayKatex = (node: Element): boolean =>
  Array.isArray(node.properties.className) &&
  node.properties.className.includes("katex-display");

const hasDisplayKatex = (node: HastRoot | Element): boolean => {
  if (node.type === "element" && isDisplayKatex(node)) return true;
  return node.children.some(
    (child) => child.type === "element" && hasDisplayKatex(child),
  );
};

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
    expect(hasDisplayKatex(hast)).toBe(true);
  });
});

type AnyNode = { type: string; value?: string; children?: AnyNode[] };

const findAll = (node: unknown, type: string): AnyNode[] => {
  const found: AnyNode[] = [];
  const walk = (current: AnyNode) => {
    if (current.type === type) found.push(current);
    for (const child of current.children ?? []) walk(child);
  };
  walk(node as AnyNode);
  return found;
};

const textOf = (node: AnyNode): string =>
  node.value ?? (node.children ?? []).map(textOf).join("");

const shape = (nodes: readonly AnyNode[]) =>
  nodes.map((node) => ({ type: node.type, value: node.value }));

const paragraphChildren = (text: string): AnyNode[] => {
  const tree = parse(text);
  expect(tree.children).toHaveLength(1);
  expect(tree.children[0]!.type).toBe("paragraph");
  return (tree.children[0] as unknown as AnyNode).children ?? [];
};

describe("single-dollar inline math", () => {
  it("keeps padded dollars literal", () => {
    expect(shape(paragraphChildren("$ sd $"))).toEqual([
      { type: "text", value: "$ sd $" },
    ]);
    expect(findAll(parse("$ sd $"), "inlineMath")).toEqual([]);
  });

  it("does not parse currency ranges or currency words as math", () => {
    expect(shape(paragraphChildren("$5-$10"))).toEqual([
      { type: "text", value: "$5-$10" },
    ]);
    expect(shape(paragraphChildren("US$5 vs EU$3"))).toEqual([
      { type: "text", value: "US$5 vs EU$3" },
    ]);
  });

  it("keeps valid single-dollar math with internal spaces", () => {
    expect(shape(paragraphChildren("$a + b$"))).toEqual([
      { type: "inlineMath", value: "a + b" },
    ]);
  });

  it("keeps unpaired and escaped dollars literal", () => {
    expect(shape(paragraphChildren("x$"))).toEqual([
      { type: "text", value: "x$" },
    ]);
    expect(shape(paragraphChildren("$x and $y"))).toEqual([
      { type: "text", value: "$x and $y" },
    ]);
    expect(shape(paragraphChildren("\\$x\\$"))).toEqual([
      { type: "text", value: "$x$" },
    ]);
  });

  it("recovers valid math hidden by greedy pairing", () => {
    expect(shape(paragraphChildren("$ sd $x$"))).toEqual([
      { type: "text", value: "$ sd " },
      { type: "inlineMath", value: "x" },
    ]);
    expect(shape(paragraphChildren("$ sd $x$ and $y$"))).toEqual([
      { type: "text", value: "$ sd " },
      { type: "inlineMath", value: "x" },
      { type: "text", value: " and " },
      { type: "inlineMath", value: "y" },
    ]);
  });

  it("does not turn an escaped dollar next to rejected math into math", () => {
    const tree = parse("$ sd $ \\$x$");
    expect(findAll(tree, "inlineMath")).toEqual([]);
    expect(textOf(tree as unknown as AnyNode)).toBe("$ sd $ $x$");
  });

  it("keeps table cells independent for currency and valid math", () => {
    const table = [
      "| A | B |",
      "| --- | --- |",
      "| US$5 vs EU$3 | $x$ |",
      "| $ sd $ | $a + b$ |",
      "| $5 | 10$ |",
    ].join("\n");
    const tree = parse(table);
    const tableNode = findAll(tree, "table")[0]!;
    const rows = findAll(tableNode, "tableRow");
    expect(
      rows.map((row) =>
        (row.children ?? []).map((cell) => shape(cell.children ?? [])),
      ),
    ).toEqual([
      [[{ type: "text", value: "A" }], [{ type: "text", value: "B" }]],
      [
        [{ type: "text", value: "US$5 vs EU$3" }],
        [{ type: "inlineMath", value: "x" }],
      ],
      [
        [{ type: "text", value: "$ sd $" }],
        [{ type: "inlineMath", value: "a + b" }],
      ],
      [[{ type: "text", value: "$5" }], [{ type: "text", value: "10$" }]],
    ]);
    expect(JSON.stringify(render(table))).toContain("katex");
  });
});
