/** Selection tools: copy serialization and the emoji highlight bar. The
 *  native selection text is authoritative unless the selection spans emoji
 *  images, which carry no text of their own; then the ranges are serialized
 *  from the live DOM with each image restored to its character and block
 *  boundaries turned into newlines, so text/plain keeps both the emoji and
 *  the paragraph structure. Non-selectable subtrees (buttons, chips, chrome)
 *  are skipped exactly as the native selection skips them — a cloned range
 *  would carry their labels and block newlines into the copy. WebKit paints
 *  no selection background behind replaced elements, so the wrapper span
 *  around each image carries the highlight bar while its image is selected. */

/** Block-level tags whose text ends a line when a selection is serialized. */
const COPY_BLOCK_TAGS = new Set([
  "p",
  "div",
  "li",
  "ul",
  "ol",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "pre",
  "blockquote",
  "table",
  "tr",
  "section",
  "article",
]);

/** Whether the child at `index` of `node` sits strictly inside the range:
 *  its start before the range's end and its end after the range's start, so
 *  boundary touches stay out. Two collapsed boundary ranges and the two
 *  comparison modes every engine agrees on. */
const intersectTest = (range: Range) => {
  const start = document.createRange();
  const end = document.createRange();
  return (node: Node, index: number): boolean => {
    start.setStart(node, index);
    start.collapse(true);
    end.setStart(node, index + 1);
    end.collapse(true);
    return (
      range.compareBoundaryPoints(Range.END_TO_END, start) > 0 &&
      range.compareBoundaryPoints(Range.START_TO_START, end) < 0
    );
  };
};

/** One range's selected content in document order. `null` marks a subtree
 *  with nothing selectable, so chrome blocks contribute nothing; empty
 *  blocks (chrome placeholders, empty paragraphs) contribute nothing either.
 *  Block boundaries become one leading newline each — nested containers and
 *  empty shells never stack stray newlines the way per-block trailing ones
 *  would. */
const rangeText = (range: Range): string => {
  const intersects = intersectTest(range);
  const walk = (node: Node): string | null => {
    if (node.nodeType === Node.TEXT_NODE) {
      const value = node.nodeValue ?? "";
      const from = node === range.startContainer ? range.startOffset : 0;
      const to = node === range.endContainer ? range.endOffset : value.length;
      return value.slice(from, to);
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return null;
    const element = node as HTMLElement;
    if (element.tagName === "IMG" && element.dataset.char)
      return element.dataset.char;
    if (element.tagName === "BR") return "\n";
    // WKWebView exposes the computed value only under the prefixed property;
    // the unprefixed one reads undefined there, so chrome would leak into a
    // select-all copy. Honour whichever the engine reports.
    const style = getComputedStyle(element);
    if (style.userSelect === "none" || style.webkitUserSelect === "none")
      return null;
    let out = "";
    let selectable = false;
    const children = [...element.childNodes];
    for (let index = 0; index < children.length; index++) {
      if (!intersects(element, index)) continue;
      const child = children[index];
      const part = walk(child);
      if (part === null) continue;
      selectable = true;
      if (part === "") continue;
      if (
        out !== "" &&
        child.nodeType === Node.ELEMENT_NODE &&
        COPY_BLOCK_TAGS.has((child as HTMLElement).tagName.toLowerCase())
      )
        out += "\n";
      out += part;
    }
    if (!selectable && children.length > 0) return null;
    return out;
  };
  const root = range.commonAncestorContainer;
  if (root.nodeType === Node.TEXT_NODE) return walk(root) ?? "";
  const element =
    root.nodeType === Node.DOCUMENT_NODE
      ? (root as Document).documentElement
      : (root as HTMLElement);
  return walk(element) ?? "";
};

/** The native selection text, unless the selection spans emoji images. */
export const selectionText = (
  selection: Selection,
  fallback: string,
): string => {
  const ranges: Range[] = [];
  for (let index = 0; index < selection.rangeCount; index++)
    ranges.push(selection.getRangeAt(index));
  const hasEmoji = ranges.some((range) =>
    range.cloneContents().querySelector("img[data-char]"),
  );
  if (!hasEmoji) return fallback;
  return ranges.map(rangeText).join("").replace(/\n$/, "");
};

/** Mark the wrapper spans of selected emoji images and unmark the rest.
 *  Intersection rides the same strict boundary test as the copy serializer,
 *  so a selection ending right at an image never highlights it. */
export const syncEmojiSelection = (
  selection: Selection | null,
  marked: Set<HTMLElement>,
): void => {
  const next = new Set<HTMLElement>();
  if (selection && !selection.isCollapsed) {
    for (let index = 0; index < selection.rangeCount; index++) {
      const range = selection.getRangeAt(index);
      const intersects = intersectTest(range);
      const ancestor = range.commonAncestorContainer;
      const scope =
        ancestor instanceof Element
          ? ancestor
          : (ancestor.parentElement ?? document.body);
      for (const img of scope.querySelectorAll("img.aui-emoji")) {
        const parent = img.parentNode;
        if (!parent) continue;
        if (!intersects(parent, [...parent.childNodes].indexOf(img))) continue;
        const wrap = img.closest(".aui-emoji-wrap");
        if (wrap) next.add(wrap as HTMLElement);
      }
    }
  }
  for (const el of marked)
    if (!next.has(el)) el.classList.remove("aui-emoji-selected");
  for (const el of next)
    if (!marked.has(el)) el.classList.add("aui-emoji-selected");
  marked.clear();
  for (const el of next) marked.add(el);
};
