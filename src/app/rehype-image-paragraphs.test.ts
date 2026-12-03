import { describe, expect, it } from "vitest";
import {
  rehypeImageParagraphs,
  type HastNode,
} from "./rehype-image-paragraphs";

const root = (children: HastNode[]): HastNode => ({ type: "root", children });

const image = (): HastNode => ({
  type: "element",
  tagName: "img",
  properties: { src: "/workspace/a.png" },
  children: [],
});

const classes = (node: HastNode | undefined): unknown =>
  node?.properties?.className;

describe("rehypeImageParagraphs", () => {
  it("turns an image paragraph into a styled div", () => {
    const tree = root([
      {
        type: "element",
        tagName: "p",
        children: [image()],
      },
    ]);
    rehypeImageParagraphs()(tree);
    expect(tree.children?.[0]?.tagName).toBe("div");
    expect(classes(tree.children?.[0])).toContain("aui-md-p");
  });

  it("leaves a text-only paragraph alone", () => {
    const tree = root([
      {
        type: "element",
        tagName: "p",
        children: [{ type: "text", value: "hello" }],
      },
    ]);
    rehypeImageParagraphs()(tree);
    expect(tree.children?.[0]?.tagName).toBe("p");
  });

  it("finds an image wrapped in a link", () => {
    const tree = root([
      {
        type: "element",
        tagName: "p",
        children: [
          {
            type: "element",
            tagName: "a",
            properties: { href: "#" },
            children: [image()],
          },
        ],
      },
    ]);
    rehypeImageParagraphs()(tree);
    expect(tree.children?.[0]?.tagName).toBe("div");
  });
});
