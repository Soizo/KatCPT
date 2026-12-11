/** Selection tools: copy serialization and the emoji highlight bar. The
 *  native selection text is authoritative unless the selection spans emoji
 *  images, which carry no text of their own; then the cloned ranges are
 *  walked with each image restored to its character and block boundaries
 *  turned into newlines, so text/plain keeps both the emoji and the
 *  paragraph structure. WebKit paints no selection background behind
 *  replaced elements, so the wrapper span around each image carries the
 *  highlight bar while its image is selected. */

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

export const fragmentText = (node: Node): string => {
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue ?? "";
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const element = node as HTMLElement;
  if (element.tagName === "IMG" && element.dataset.char)
    return element.dataset.char;
  if (element.tagName === "BR") return "\n";
  const inner = [...element.childNodes].map(fragmentText).join("");
  return COPY_BLOCK_TAGS.has(element.tagName.toLowerCase())
    ? `${inner}\n`
    : inner;
};

/** The native selection text, unless the selection spans emoji images. */
export const selectionText = (
  selection: Selection,
  fallback: string,
): string => {
  let hasEmoji = false;
  const parts: string[] = [];
  for (let index = 0; index < selection.rangeCount; index++) {
    const fragment = selection.getRangeAt(index).cloneContents();
    if (fragment.querySelector("img[data-char]")) hasEmoji = true;
    parts.push([...fragment.childNodes].map(fragmentText).join(""));
  }
  return hasEmoji ? parts.join("").replace(/\n$/, "") : fallback;
};

/** Mark the wrapper spans of selected emoji images and unmark the rest.
 *  Intersection rides two collapsed boundary ranges and the two comparison
 *  modes every engine agrees on: the image's start must sit strictly before
 *  the selection's end and its end strictly after the selection's start, so
 *  a selection ending right at an image never highlights it. */
export const syncEmojiSelection = (
  selection: Selection | null,
  marked: Set<HTMLElement>,
): void => {
  const next = new Set<HTMLElement>();
  if (selection && !selection.isCollapsed) {
    const start = document.createRange();
    const end = document.createRange();
    for (let index = 0; index < selection.rangeCount; index++) {
      const range = selection.getRangeAt(index);
      const ancestor = range.commonAncestorContainer;
      const scope =
        ancestor instanceof Element
          ? ancestor
          : (ancestor.parentElement ?? document.body);
      for (const img of scope.querySelectorAll("img.aui-emoji")) {
        const parent = img.parentNode;
        if (!parent) continue;
        const offset = [...parent.childNodes].indexOf(img);
        start.setStart(parent, offset);
        start.collapse(true);
        end.setStart(parent, offset + 1);
        end.collapse(true);
        if (
          range.compareBoundaryPoints(Range.END_TO_END, start) > 0 &&
          range.compareBoundaryPoints(Range.START_TO_START, end) < 0
        ) {
          const wrap = img.closest(".aui-emoji-wrap");
          if (wrap) next.add(wrap as HTMLElement);
        }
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
