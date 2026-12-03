/* Rehype pass: a paragraph that contains an image becomes a styled div.
   The markdown image renderer mounts the assistant-ui Image element, which is
   a block; leaving it inside a <p> produces invalid nesting (a div inside a
   paragraph). The text keeps the paragraph classes, so the look is unchanged. */

export type HastNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

const containsImage = (node: HastNode): boolean => {
  if (node.type === "element" && node.tagName === "img") return true;
  return node.children?.some(containsImage) ?? false;
};

const walk = (node: HastNode): void => {
  if (!node.children) return;
  node.children = node.children.map((child) => {
    if (
      child.type === "element" &&
      child.tagName === "p" &&
      child.children?.some(containsImage)
    ) {
      return {
        ...child,
        tagName: "div",
        properties: {
          ...child.properties,
          className: [
            "aui-md-p",
            "my-3",
            "leading-relaxed",
            "first:mt-0",
            "last:mb-0",
          ],
        },
      };
    }
    walk(child);
    return child;
  });
};

/** Rehype plugin: keep block images out of paragraphs. */
export const rehypeImageParagraphs =
  () =>
  (tree: HastNode): void => {
    walk(tree);
  };
