/** Query highlighting for the in-session find bar via the CSS Custom Highlight
 *  API: ranges over the rendered text nodes, no DOM mutation (React-safe). All
 *  matching messages get a quiet mark; the navigated message gets a stronger
 *  one. Falls back to nothing where the API is unavailable. */

const FIND_HIGHLIGHT = "katcpt-find";
const ACTIVE_ATTR = "data-find-active";

/** Case-insensitive, non-overlapping match offsets of `needle` in `text`. */
export const matchOffsets = (text: string, needle: string): number[] => {
  const n = needle.toLowerCase();
  if (!n) return [];
  const haystack = text.toLowerCase();
  const offsets: number[] = [];
  let start = haystack.indexOf(n);
  while (start !== -1) {
    offsets.push(start);
    start = haystack.indexOf(n, start + n.length);
  }
  return offsets;
};

const rangesForQuery = (root: HTMLElement, needle: string): Range[] => {
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null = walker.nextNode();
  while (node) {
    const text = node.textContent ?? "";
    for (const offset of matchOffsets(text, needle)) {
      const range = new Range();
      range.setStart(node, offset);
      range.setEnd(node, offset + needle.length);
      ranges.push(range);
    }
    node = walker.nextNode();
  }
  return ranges;
};

const highlightsAvailable = (): boolean =>
  typeof CSS !== "undefined" && typeof CSS.highlights !== "undefined";

export const clearFindHighlights = (): void => {
  if (highlightsAvailable()) CSS.highlights.delete(FIND_HIGHLIGHT);
  document
    .querySelectorAll(`[${ACTIVE_ATTR}]`)
    .forEach((element) => element.removeAttribute(ACTIVE_ATTR));
};

/** Mark the query across the matching messages; the navigated message gets a
 *  quiet full-width band (data-find-active). Call again on query/navigation
 *  changes; clear when the bar closes. */
export const applyFindHighlights = (
  messageIds: readonly string[],
  query: string,
  activeId?: string,
): void => {
  clearFindHighlights();
  const needle = query.trim();
  if (!needle) return;
  const all: Range[] = [];
  for (const id of messageIds) {
    const element = document.querySelector<HTMLElement>(
      `[data-message-id="${CSS.escape(id)}"]`,
    );
    if (!element) continue;
    all.push(...rangesForQuery(element, needle));
    if (id === activeId) element.setAttribute(ACTIVE_ATTR, "");
  }
  if (all.length && highlightsAvailable())
    CSS.highlights.set(FIND_HIGHLIGHT, new Highlight(...all));
};
