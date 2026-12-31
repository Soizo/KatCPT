/** Text highlighting via the CSS Custom Highlight API: ranges over rendered
 *  text nodes, no DOM mutation (React-safe). Backs the in-session find bar and
 *  quote-to-source text locating. Ranges match across inline element splits
 *  (e.g. `**bold**` spans) and skip `data-aui-quote-selectable="false"` subtrees
 *  (quote cards/chrome). Falls back to nothing where API is unavailable. */

import { matchRawRanges } from "./session-search";

const FIND_HIGHLIGHT = "katcpt-find";
const QUOTE_HIGHLIGHT = "katcpt-quote";
const ACTIVE_ATTR = "data-find-active";
const QUOTE_MARK_MS = 2600;
const EXCLUDED_SELECTOR =
  '[data-aui-quote-selectable="false"], script, style, noscript';
const BLOCK_SELECTOR = "p, li, pre, h1, h2, h3, h4, h5, h6, td, th, blockquote";

export const matchOffsets = (text: string, needle: string): number[] =>
  matchRawRanges(text, needle).map(({ start }) => start);

const highlightsAvailable = (): boolean =>
  typeof CSS !== "undefined" && typeof CSS.highlights !== "undefined";

type RawSpan = { start: number; end: number };

/** Raw offset ranges of `needle` in `text`, falling back to whitespace-run
 *  collapsed matching mapped back to raw spans when block newline counts
 *  differ from `Selection.toString()`. */
export const findQuoteSpans = (text: string, needle: string): RawSpan[] => {
  const direct = matchRawRanges(text, needle);
  if (direct.length) return direct;
  const collapsedNeedle = needle.replace(/\s+/g, " ").trim();
  if (!collapsedNeedle) return [];
  let value = "";
  const offsets: number[] = [];
  const ends: number[] = [];
  let i = 0;
  while (i < text.length) {
    const start = i;
    while (i < text.length && /\s/u.test(text[i])) i += 1;
    if (i > start) {
      value += " ";
      offsets.push(start);
      ends.push(i - 1);
      continue;
    }
    value += text[i];
    offsets.push(i);
    ends.push(i);
    i += 1;
  }
  return matchRawRanges(value, collapsedNeedle).map(({ start, end }) => {
    const rawStart = offsets[start];
    const rawEnd = ends[end - 1];
    return { start: rawStart ?? start, end: (rawEnd ?? end - 1) + 1 };
  });
};

type TextSpan = { node: Text; start: number; end: number };

/** Pure segment mapping: split global range [start, end) into per-text-node
 *  DOM Ranges for every overlapping span. */
export const rangesWithinSpans = (
  spans: readonly TextSpan[],
  start: number,
  end: number,
): Range[] => {
  const ranges: Range[] = [];
  for (const span of spans) {
    const from = Math.max(start, span.start) - span.start;
    const to = Math.min(end, span.end) - span.start;
    if (to <= from) continue;
    const doc = span.node.ownerDocument ?? document;
    const range = doc.createRange();
    range.setStart(span.node, from);
    range.setEnd(span.node, to);
    ranges.push(range);
  }
  return ranges;
};

const collectSpans = (
  root: HTMLElement,
): { text: string; spans: TextSpan[] } => {
  const spans: TextSpan[] = [];
  let text = "";
  let cursor = 0;
  let prevBlock: Element | null = null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null = walker.nextNode();
  while (node) {
    const data = node.textContent ?? "";
    const parent = node.parentElement;
    if (data && parent && !parent.closest(EXCLUDED_SELECTOR)) {
      const block = parent.closest(BLOCK_SELECTOR);
      if (spans.length > 0 && block !== prevBlock) {
        text += "\n";
        cursor += 1;
      }
      spans.push({
        node: node as Text,
        start: cursor,
        end: cursor + data.length,
      });
      text += data;
      cursor += data.length;
      prevBlock = block;
    }
    node = walker.nextNode();
  }
  return { text, spans };
};

/** Match `needle` across the concatenated text nodes of `root` and map back
 *  to DOM Ranges covering exactly the matched characters. */
export const rangesForText = (root: HTMLElement, needle: string): Range[] => {
  if (!needle.trim()) return [];
  const { text, spans } = collectSpans(root);
  return findQuoteSpans(text, needle).flatMap(({ start, end }) =>
    rangesWithinSpans(spans, start, end),
  );
};

export const clearFindHighlights = (): void => {
  if (highlightsAvailable()) CSS.highlights.delete(FIND_HIGHLIGHT);
  document
    .querySelectorAll(`[${ACTIVE_ATTR}]`)
    .forEach((element) => element.removeAttribute(ACTIVE_ATTR));
};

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
    all.push(...rangesForText(element, needle));
    if (id === activeId) element.setAttribute(ACTIVE_ATTR, "");
  }
  if (all.length && highlightsAvailable())
    CSS.highlights.set(FIND_HIGHLIGHT, new Highlight(...all));
};

let quoteClearTimer: number | null = null;

export const clearQuoteHighlight = (): void => {
  if (quoteClearTimer !== null) {
    window.clearTimeout(quoteClearTimer);
    quoteClearTimer = null;
  }
  if (highlightsAvailable()) CSS.highlights.delete(QUOTE_HIGHLIGHT);
};

/** Mark specific quoted text ranges with the shared highlight color and
 *  auto-clear after a few seconds (replaces any prior quote mark and timer). */
export const applyQuoteHighlight = (ranges: readonly Range[]): void => {
  clearQuoteHighlight();
  if (!ranges.length || !highlightsAvailable()) return;
  CSS.highlights.set(QUOTE_HIGHLIGHT, new Highlight(...ranges));
  quoteClearTimer = window.setTimeout(() => {
    quoteClearTimer = null;
    if (highlightsAvailable()) CSS.highlights.delete(QUOTE_HIGHLIGHT);
  }, QUOTE_MARK_MS);
};
