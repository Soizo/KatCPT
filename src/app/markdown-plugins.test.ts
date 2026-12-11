import { describe, expect, it } from "vitest";
import type { Root } from "mdast";
import { unified } from "unified";
import { VFile } from "vfile";
import remarkParse from "remark-parse";
import { markdownRemarkPlugins } from "./markdown-plugins";

const parse = (text: string): Root => {
  const processor = unified().use(remarkParse).use(markdownRemarkPlugins);
  const file = new VFile(text);
  const tree = processor.parse(file);
  processor.runSync(tree, file);
  return tree as Root;
};

type Node = { type: string; children?: Node[]; value?: string };

const nodesOfType = (tree: Root, type: string): Node[] => {
  const found: Node[] = [];
  const walk = (node: Node) => {
    if (node.type === type) found.push(node);
    for (const child of node.children ?? []) walk(child);
  };
  walk(tree as unknown as Node);
  return found;
};

const textOf = (node: Node): string =>
  node.value ?? (node.children ?? []).map(textOf).join("");

describe("CJK-friendly emphasis", () => {
  it("parses bold glued to CJK punctuation on both sides", () => {
    const strong = nodesOfType(parse("。**加粗**："), "strong");
    expect(strong.map(textOf)).toEqual(["加粗"]);
  });

  it("parses bold whose closing marker sits inside CJK punctuation", () => {
    const strong = nodesOfType(parse("**加粗。**后续"), "strong");
    expect(strong.map(textOf)).toEqual(["加粗。"]);
  });

  it("parses bold wrapped in fullwidth parentheses", () => {
    const strong = nodesOfType(parse("（**加粗**）"), "strong");
    expect(strong.map(textOf)).toEqual(["加粗"]);
  });

  it("keeps bold between Han characters working", () => {
    const strong = nodesOfType(parse("中文**加粗**中文"), "strong");
    expect(strong.map(textOf)).toEqual(["加粗"]);
  });

  it("parses strikethrough glued to CJK punctuation", () => {
    const del = nodesOfType(parse("~~删除。~~后续"), "delete");
    expect(del.map(textOf)).toEqual(["删除。"]);
  });

  it("keeps underscore intraword emphasis strict", () => {
    // Asterisks already allow intraword bold in CommonMark; underscores do
    // not, and the CJK relaxation must not change that.
    const strong = nodesOfType(parse("a**b**c"), "strong");
    expect(strong.map(textOf)).toEqual(["b"]);
    expect(nodesOfType(parse("a__b__c"), "strong")).toEqual([]);
    expect(nodesOfType(parse("中文__加粗__中文"), "strong")).toEqual([]);
    const spaced = nodesOfType(parse("a **b** c"), "strong");
    expect(spaced.map(textOf)).toEqual(["b"]);
  });

  it("leaves code spans alone", () => {
    const tree = parse("`。**x**：`");
    expect(nodesOfType(tree, "strong")).toEqual([]);
    expect(nodesOfType(tree, "inlineCode").map(textOf)).toEqual(["。**x**："]);
  });
});
