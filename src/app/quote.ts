/** Pure helpers for quote selection routing and link-menu formatting. Quote
 *  itself uses assistant-ui's official composer.setQuote / QuoteInfo channel
 *  (see quote-ui.tsx); these helpers only decide what right-clicks open and
 *  format link labels/URLs. Pinned by quote.test.ts. */

import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { externalHref } from "./external-link";
import { remarkInlineMath } from "./remark-inline-math";

type MdNode = {
  type: string;
  value?: string;
  alt?: string;
  children?: MdNode[];
};

const plainProcessor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkMath)
  .use(remarkInlineMath);

const BLOCK_CONTAINERS = new Set(["root", "list", "listItem", "blockquote"]);

const plainTextOf = (node: MdNode): string => {
  switch (node.type) {
    case "text":
    case "inlineCode":
    case "inlineMath":
    case "math":
    case "code":
      return node.value ?? "";
    case "image":
      return node.alt ?? "";
    case "html":
    case "thematicBreak":
      return "";
    default: {
      const children = node.children ?? [];
      // Space only between block containers' children (paragraphs, headings,
      // list items); inline children keep their own source spacing so adjacent
      // CJK punctuation like "code。" never gains a stray space.
      const separateBySpace = BLOCK_CONTAINERS.has(node.type);
      const pieces = children.map(plainTextOf).filter((piece) => piece !== "");
      return pieces.join(separateBySpace ? " " : "");
    }
  }
};

/** Display-only plain text for quote cards: strips Markdown link targets,
 *  emphasis/heading/list/quote/code syntax via remark AST (keeping literal
 *  `snake_case` and inline-code characters intact), keeps link labels and math
 *  source, and collapses all newlines/whitespace runs into single spaces. The
 *  stored QuoteInfo.text for the model is never altered by this. */
export const quoteDisplayText = (text: string): string =>
  plainTextOf(plainProcessor.parse(text) as MdNode)
    .replace(/\s+/g, " ")
    .trim();

const MESSAGE_PROSE_SELECTOR =
  '[data-slot="aui_assistant-message-content"], .aui-user-message-content';
const LINK_SELECTOR = "a[href], a[xlink\\:href]";
const EDITABLE_SELECTOR =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';
const QUOTE_PILL_SELECTOR = '[data-slot="aui_app-selection-quote"]';

export const isEditableTarget = (target: Element | null): boolean =>
  target !== null && target.closest(EDITABLE_SELECTOR) !== null;

export const isMessageProseTarget = (target: Element | null): boolean =>
  target !== null &&
  !isEditableTarget(target) &&
  target.closest(MESSAGE_PROSE_SELECTOR) !== null;

export const isQuotePillTarget = (target: Element | null): boolean =>
  target !== null && target.closest(QUOTE_PILL_SELECTOR) !== null;

/** Whether two nodes sit in the same message prose block (scopes restoring a
 *  just-collapsed selection to the block being right-clicked). */
export const inSameMessageProse = (a: Node | null, b: Node | null): boolean => {
  if (!a || !b) return false;
  const aEl = a instanceof Element ? a : a.parentElement;
  const bEl = b instanceof Element ? b : b.parentElement;
  if (!aEl || !bEl) return false;
  const root = aEl.closest(MESSAGE_PROSE_SELECTOR);
  return root !== null && root === bEl.closest(MESSAGE_PROSE_SELECTOR);
};

/** Whether both ends of a DOM selection sit inside the same prose block. */
export const isProseSelection = (
  anchorNode: Node | null,
  focusNode: Node | null,
): boolean => {
  const anchorEl =
    anchorNode instanceof Element ? anchorNode : anchorNode?.parentElement;
  const focusEl =
    focusNode instanceof Element ? focusNode : focusNode?.parentElement;
  if (!anchorEl || !focusEl) return false;
  const anchorProse = anchorEl.closest(MESSAGE_PROSE_SELECTOR);
  const focusProse = focusEl.closest(MESSAGE_PROSE_SELECTOR);
  return anchorProse !== null && anchorProse === focusProse;
};

/** Message DOM element id (`data-message-id` on MessagePrimitive.Root) that
 *  contains `node`, or "" when outside a message. */
export const messageIdOfNode = (node: Node | null): string => {
  const el = node instanceof Element ? node : node?.parentElement;
  return (
    el?.closest("[data-message-id]")?.getAttribute("data-message-id") ?? ""
  );
};

/** Word span around a character offset for right-click-without-selection
 *  word selection. Clicking trailing whitespace directly after a word (or
 *  past its end) selects that word; clicking inside a multi-space run returns
 *  null. */
export const wordBoundsInText = (
  text: string,
  offset: number,
): { start: number; end: number } | null => {
  if (!text) return null;
  const clamped = Math.max(0, Math.min(text.length, Math.trunc(offset)));
  let at = clamped;
  if (
    at === text.length ||
    (at > 0 && /\s/u.test(text[at]) && !/\s/u.test(text[at - 1]))
  ) {
    at -= 1;
  }
  if (/\s/u.test(text[at])) return null;
  let start = at;
  let end = at + 1;
  while (start > 0 && !/\s/u.test(text[start - 1])) start -= 1;
  while (end < text.length && !/\s/u.test(text[end])) end += 1;
  return start < end ? { start, end } : null;
};

/** The `<a>` a right-click should show the Luma link menu for, or null for no
 *  link, editable field, or fragment-only `#` href. */
export const linkAnchorOf = (target: Element | null): Element | null => {
  if (!target || target.closest(EDITABLE_SELECTOR)) return null;
  const anchor = target.closest(LINK_SELECTOR);
  if (!anchor) return null;
  const href = anchor.getAttribute("href") ?? anchor.getAttribute("xlink:href");
  if (!href || href.startsWith("#")) return null;
  return anchor;
};

/** Link-menu snapshot fields. `openUrl` is only set for external http(s)
 *  targets that `externalHref` approves (the `open_url` command refuses other
 *  schemes and links must never load inside the IPC-capable webview);
 *  `copyUrl` is the resolved address; `text` is the link's plain label. */
export const linkMenuUrls = (
  anchor: Element,
  baseHref: string,
): { text: string; copyUrl: string; openUrl?: string } | null => {
  const rawHref =
    anchor.getAttribute("href") ?? anchor.getAttribute("xlink:href");
  if (!rawHref || rawHref.startsWith("#")) return null;
  let copyUrl = rawHref;
  try {
    copyUrl = new URL(rawHref, baseHref).href;
  } catch {
    copyUrl = rawHref;
  }
  const text = anchor.textContent?.replace(/\s+/g, " ").trim() || copyUrl;
  const openUrl = externalHref(rawHref, baseHref);
  return openUrl ? { text, copyUrl, openUrl } : { text, copyUrl };
};

/** Inline CommonMark link `[label](url)`: escapes backslashes and brackets in
 *  the label, and angle-wraps destinations containing whitespace or parens. */
export const markdownLink = (text: string, url: string): string => {
  const label = text
    .replace(/\\/g, "\\\\")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]");
  const destination = /[\s()]/u.test(url) ? `<${url}>` : url;
  return `[${label}](${destination})`;
};

/** Next enabled index for keyboard ArrowUp/ArrowDown highlight cycling without
 *  moving DOM focus (so the DOM text selection stays intact). */
export const nextEnabledIndex = (
  disabled: boolean[],
  current: number | null,
  step: 1 | -1,
): number | null => {
  const count = disabled.length;
  if (count === 0) return null;
  const start = current === null ? (step === 1 ? 0 : count - 1) : current;
  for (let i = 0; i < count; i++) {
    const index = (((start + step * i) % count) + count) % count;
    if (!disabled[index]) return index;
  }
  return null;
};

/** Focus the target Lexical composer on the next frame (after quote state
 *  commits), leaving the draft text and its caret intact. LexicalComposerInput
 *  puts `data-slot` on its outer wrapper, so the edit target focuses the inner
 *  contenteditable. */
export const focusComposerSoon = (
  target: "thread" | "edit" = "thread",
): void => {
  requestAnimationFrame(() => {
    if (target === "edit") {
      const wrapper = document.querySelector<HTMLElement>(
        '[data-slot="aui_edit-composer-input"]',
      );
      const input =
        wrapper?.querySelector<HTMLElement>('[contenteditable="true"]') ??
        wrapper;
      input?.focus({ preventScroll: true });
      return;
    }
    const wrapper = document.querySelector<HTMLElement>(
      '[data-slot="aui_composer-input"]',
    );
    const input =
      wrapper?.querySelector<HTMLElement>('[contenteditable="true"]') ??
      wrapper;
    input?.focus({ preventScroll: true });
  });
};
