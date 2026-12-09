import { describe, expect, it } from "vitest";
import { rehypeCopySource, tableToMarkdown } from "./rehype-copy-source";

type Node = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
};

const text = (value: string): Node => ({ type: "text", value });

const cell = (tagName: "th" | "td", value: string): Node => ({
  type: "element",
  tagName,
  children: [text(value)],
});

const row = (cells: Node[]): Node => ({
  type: "element",
  tagName: "tr",
  children: cells,
});

const table = (headers: string[], rows: string[][]): Node => ({
  type: "element",
  tagName: "table",
  children: [
    {
      type: "element",
      tagName: "thead",
      children: [row(headers.map((value) => cell("th", value)))],
    },
    {
      type: "element",
      tagName: "tbody",
      children: rows.map((values) =>
        row(values.map((value) => cell("td", value))),
      ),
    },
  ],
});

describe("tableToMarkdown", () => {
  it("keeps the header and body rows", () => {
    expect(tableToMarkdown(table(["Name", "Count"], [["Kat", "2"]]))).toBe(
      ["| Name | Count |", "| --- | --- |", "| Kat | 2 |"].join("\n"),
    );
  });

  it("escapes pipes and flattens whitespace", () => {
    expect(tableToMarkdown(table(["A|B"], [["in  line\nbreak"]]))).toBe(
      ["| A\\|B |", "| --- |", "| in line break |"].join("\n"),
    );
  });
});

describe("rehypeCopySource", () => {
  it("wraps display math with its source", () => {
    const tree: Node = {
      type: "root",
      children: [
        {
          type: "element",
          tagName: "pre",
          children: [
            {
              type: "element",
              tagName: "code",
              properties: { className: ["language-math", "math-display"] },
              children: [text("x^2")],
            },
          ],
        },
      ],
    };
    rehypeCopySource()(tree);
    const wrapper = tree.children?.[0];
    expect(wrapper?.properties?.dataLatex).toBe("x^2");
    expect(wrapper?.children?.[0]?.tagName).toBe("pre");
  });

  it("leaves inline math alone", () => {
    const tree: Node = {
      type: "root",
      children: [
        {
          type: "element",
          tagName: "code",
          properties: { className: ["language-math", "math-inline"] },
          children: [text("x")],
        },
      ],
    };
    rehypeCopySource()(tree);
    expect(tree.children?.[0]?.tagName).toBe("code");
  });
});
