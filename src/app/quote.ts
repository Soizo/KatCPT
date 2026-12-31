/** Selection-to-composer quoting shared by the floating pill and the Luma
 *  context menu. Pure helpers live here so the branch logic runs under vitest
 *  without mounting a composer. */

export const QUOTE_REQUEST_EVENT = "katcpt:quote";

const MESSAGE_PROSE_SELECTOR =
  '[data-slot="aui_assistant-message-content"], .aui-user-message-content';
const LINK_SELECTOR = "a[href], a[xlink\\:href]";
const EDITABLE_SELECTOR =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"]';
const VIEWPORT_SELECTOR = '[data-slot="aui_thread-viewport"]';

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

/** Whether a `contextmenu` event on `target` should open the Luma Quote/Copy
 *  menu. Only non-editable message prose with a non-blank text selection
 *  qualifies; links, editable fields and selections elsewhere return false so
 *  the caller leaves the native menu untouched. */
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

/** In-window request consumed by QuotePlugin inside LexicalComposerInput. */
export const requestQuote = (text: string): void => {
  window.dispatchEvent(
    new CustomEvent<string>(QUOTE_REQUEST_EVENT, { detail: text }),
  );
};
