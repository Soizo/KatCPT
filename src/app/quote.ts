/** Selection-to-composer quoting shared by the floating pill and the Luma
 *  context menu. Pure helpers live here so the branch logic runs under vitest
 *  without mounting a composer. */

import { externalHref } from "./external-link";

export const QUOTE_REQUEST_EVENT = "katcpt:quote";

const MESSAGE_PROSE_SELECTOR =
  '[data-slot="aui_assistant-message-content"], .aui-user-message-content';
const LINK_SELECTOR = "a[href], a[xlink\\:href]";
const EDITABLE_SELECTOR =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';
const VIEWPORT_SELECTOR = '[data-slot="aui_thread-viewport"]';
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

export type QuoteAnchorRect = {
  x: number;
  y: number;
  width: number;
  height: number;
  top: number;
  left: number;
  right: number;
  bottom: number;
};

/** The scrolling chat viewport bounds floating-quote positioning and clamping
 *  (keeps a flipped pill from covering the toolbar or the composer). */
export const transcriptViewport = (): Element | null =>
  document.querySelector(VIEWPORT_SELECTOR);

/** Format `selection` as a Markdown blockquote appended to `draft` with one
 *  blank line separating them and a trailing `\n\n`. The trailing `\n\n` is
 *  load-bearing: SyncPlugin splits draft text on `\n` into Lexical paragraphs
 *  and selects the end, so two empty trailing paragraphs put the caret on the
 *  last one. Typing there then yields `> quote\n\ntext`, which closes the
 *  blockquote; a single `\n` would be read as a CommonMark lazy continuation
 *  and swallowed back into the quote. */
export const formatQuoteAppend = (draft: string, selection: string): string => {
  const lines = selection.replace(/\r\n?/g, "\n").split("\n");
  // Drop surrounding blank lines only, never the first line's indentation.
  while (lines.length > 0 && lines[0].trim().length === 0) lines.shift();
  while (lines.length > 0 && lines[lines.length - 1].trim().length === 0)
    lines.pop();
  if (lines.length === 0) return draft;
  const blockquote = lines
    .map((line) => {
      const trimmedEnd = line.trimEnd();
      return trimmedEnd.length > 0 ? `> ${trimmedEnd}` : ">";
    })
    .join("\n");
  const base = draft.replace(/\n+$/u, "");
  const prefix = base.length > 0 ? `${base}\n\n` : "";
  return `${prefix}${blockquote}\n\n`;
};

/** The `<a>` a right-click should show the Luma link menu for, or null for
 *  no link, editable field, or fragment-only `#` href (fragment links fall
 *  through to prose word/selection handling rather than link actions). */
export const linkAnchorOf = (target: Element | null): Element | null => {
  if (!target || target.closest(EDITABLE_SELECTOR)) return null;
  const anchor = target.closest(LINK_SELECTOR);
  if (!anchor) return null;
  const href = anchor.getAttribute("href") ?? anchor.getAttribute("xlink:href");
  if (!href || href.startsWith("#")) return null;
  return anchor;
};

/** URLs for the link menu. `openUrl` is only set for external http(s) targets
 *  that `externalHref` approves (the `open_url` command refuses other schemes
 *  and links must never load inside the IPC-capable webview); `copyUrl` is the
 *  resolved address for plain-text copying. */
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

/** Whether a `contextmenu` event on `target` should open the Luma Quote/Copy
 *  menu. Only non-editable message prose with a non-blank text selection
 *  qualifies; links (handled by `linkAnchorOf` first), editable fields and
 *  selections elsewhere return false so the native menu is left untouched. */
export const shouldOpenQuoteMenu = (
  target: Element | null,
  selectedText: string,
): boolean => {
  if (!target || !selectedText.trim()) return false;
  if (target.closest(LINK_SELECTOR) || target.closest(EDITABLE_SELECTOR))
    return false;
  return target.closest(MESSAGE_PROSE_SELECTOR) !== null;
};

/** Whether both ends of a DOM selection sit inside the same message's prose
 *  block (cross-message drags and chrome/composer selections do not qualify). */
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

/** Intersect a selection rect with the visible chat viewport so tall or partly
 *  scrolled selections anchor to their visible region instead of an off-screen
 *  edge. Returns null when nothing of the selection is visible. */
export const visibleSelectionRect = (
  rect: { top: number; bottom: number; left: number; right: number },
  bounds: { top: number; bottom: number; left: number; right: number },
): QuoteAnchorRect | null => {
  const left = Math.max(rect.left, bounds.left);
  const right = Math.min(rect.right, bounds.right);
  const top = Math.max(rect.top, bounds.top);
  const bottom = Math.min(rect.bottom, bounds.bottom);
  if (right <= left || bottom <= top) return null;
  return {
    x: left,
    y: top,
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
  };
};

/** Next enabled index for keyboard ArrowUp/ArrowDown highlight cycling without
 *  moving DOM focus (so the DOM text selection stays intact). `current` null
 *  starts from the top for `step` 1 or bottom for `-1`. Returns null when all
 *  entries are disabled. */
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

/** In-window request consumed by QuotePlugin inside LexicalComposerInput. */
export const requestQuote = (text: string): void => {
  window.dispatchEvent(
    new CustomEvent<string>(QUOTE_REQUEST_EVENT, { detail: text }),
  );
};
