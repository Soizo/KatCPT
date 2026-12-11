/** Selection copy serialization: the native selection text is authoritative
 *  unless the selection spans emoji images, which carry no text of their own.
 *  Then the cloned ranges are walked with each image restored to its
 *  character and block boundaries turned into newlines, so text/plain keeps
 *  both the emoji and the paragraph structure. */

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
