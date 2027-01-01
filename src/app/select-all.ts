/** ⌘A / Ctrl+A select-all for the conversation transcript. Native select-all
 *  fails here because (a) the Lexical composer usually holds focus so ⌘A
 *  selects an empty/invisible draft instead of chat text, and (b) WebKit's
 *  document selectAll canonicalizes endpoints across user-select: none chrome
 *  into collapsed ranges. We build one real DOM Range over text nodes outside
 *  user-select: none subtrees and pair it with a deterministic plain-text copy
 *  payload while that exact range stays selected. Never use multi-range
 *  addRange (Blink/WebKit ignore ranges after the first). */

import { isImeComposing } from "./ime";

const COMPOSER_SELECTOR = '[data-slot="aui_composer-input"]';
const NATIVE_FIELD_SELECTOR = "input, textarea, select";
const OTHER_EDITABLE_SELECTOR =
  '[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';
const MESSAGE_GROUP_SELECTOR = '[data-slot="aui_message-group"]';
const TRANSCRIPT_FALLBACK_SELECTOR = '[data-slot="aui_thread-viewport"]';
const BLOCK_SELECTOR = "p, li, pre, h1, h2, h3, h4, h5, h6, td, th, blockquote";
const NON_TEXT_TAGS = "script, style, noscript";

export type SelectAllContext = "native-field" | "composer" | "outside";
export type SelectAllAction = "native" | "conversation";

export type SelectAllKeyInput = {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
  keyCode?: number;
};

/** Pure scope decision: native inputs keep native select-all; an unfocused
 *  or empty composer lets ⌘A select the conversation; a non-empty composer
 *  keeps the first ⌘A for its own draft and gives the second (already fully
 *  selected) to the conversation. */
export const decideSelectAllAction = (
  event: SelectAllKeyInput,
  context: SelectAllContext,
  composerDraftText: string,
  composerAllSelected: boolean,
): SelectAllAction => {
  if (isImeComposing(event)) return "native";
  if (event.key.toLowerCase() !== "a") return "native";
  if (!event.metaKey && !event.ctrlKey) return "native";
  if (event.altKey || event.shiftKey) return "native";
  if (context === "native-field") return "native";
  if (
    context === "composer" &&
    composerDraftText.trim() &&
    !composerAllSelected
  )
    return "native";
  return "conversation";
};

export const selectAllContextOf = (
  target: EventTarget | null,
): SelectAllContext => {
  if (!(target instanceof Element)) return "outside";
  if (target.closest(NATIVE_FIELD_SELECTOR)) return "native-field";
  if (target.closest(COMPOSER_SELECTOR)) return "composer";
  if (target.closest(OTHER_EDITABLE_SELECTOR)) return "native-field";
  return "outside";
};

const normalizeSpace = (value: string) => value.replace(/\s+/g, " ").trim();

export const isComposerAllSelected = (
  composer: Element,
  selection: Selection | null,
): boolean => {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0)
    return false;
  if (!composer.contains(selection.anchorNode)) return false;
  const full = normalizeSpace(composer.textContent ?? "");
  const selected = normalizeSpace(selection.toString());
  return full.length > 0 && selected.length >= full.length;
};

const conversationRootOf = (doc: Document): Element | null =>
  doc.querySelector(MESSAGE_GROUP_SELECTOR) ??
  doc.querySelector(TRANSCRIPT_FALLBACK_SELECTOR);

const isUnselectableElement = (el: Element): boolean => {
  if (el.matches(NON_TEXT_TAGS)) return true;
  if (el.matches(NATIVE_FIELD_SELECTOR)) return true;
  if (el.matches(COMPOSER_SELECTOR)) return true;
  if (
    el.hasAttribute("contenteditable") &&
    el.getAttribute("contenteditable") !== "false"
  )
    return true;
  if (el instanceof HTMLElement && el.hidden) return true;
  const style = window.getComputedStyle(el);
  const webkitSelect = (
    style as CSSStyleDeclaration & { webkitUserSelect?: string }
  ).webkitUserSelect;
  if (style.userSelect === "none" || webkitSelect === "none") return true;
  return style.display === "none";
};

/** Selectable Text nodes under `root` in document order, pruning whole
 *  user-select: none / native-field / hidden / editable descendant subtrees so
 *  chrome never enters. `root` itself is the explicitly chosen conversation
 *  container: it inherits `user-select: none` from `body` in the whitelist CSS
 *  and must never prune itself. */
export const collectSelectableTextNodes = (root: Element): Text[] => {
  const out: Text[] = [];
  const visitChildren = (parent: Element) => {
    for (const child of Array.from(parent.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        if (child.textContent) out.push(child as Text);
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const el = child as Element;
        if (!isUnselectableElement(el)) visitChildren(el);
      }
    }
  };
  if (!root.matches(NON_TEXT_TAGS)) visitChildren(root);
  return out;
};

export type ConversationSelectionPlan = {
  range: Range;
  /** Clean plain text grouped by block: inline runs joined verbatim, blocks
   *  separated by a blank line, `<pre>` internal newlines preserved. */
  text: string;
};

const blockKeyOf = (node: Text, root: Element): Element =>
  node.parentElement?.closest(BLOCK_SELECTOR) ?? root;

export const buildConversationPlan = (
  doc: Document,
): ConversationSelectionPlan | null => {
  const root = conversationRootOf(doc);
  if (!root) return null;
  const nodes = collectSelectableTextNodes(root);
  if (nodes.length === 0) return null;

  const groups: { key: Element; parts: string[] }[] = [];
  for (const node of nodes) {
    const key = blockKeyOf(node, root);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.parts.push(node.data);
    else groups.push({ key, parts: [node.data] });
  }
  const blocks = groups
    .map((group) => group.parts.join("").trim())
    .filter((block) => block.length > 0);
  if (blocks.length === 0) return null;

  const contentNodes = nodes.filter((node) => node.data.trim().length > 0);
  if (contentNodes.length === 0) return null;
  const first = contentNodes[0];
  const last = contentNodes[contentNodes.length - 1];
  const startMatch = /^\s*/u.exec(first.data);
  const startOffset = startMatch ? startMatch[0].length : 0;
  const endMatch = /\s*$/u.exec(last.data);
  const endOffset = endMatch
    ? last.data.length - endMatch[0].length
    : last.data.length;
  if (first === last && endOffset <= startOffset) return null;

  const range = doc.createRange();
  range.setStart(first, startOffset);
  range.setEnd(last, endOffset);
  return { range, text: blocks.join("\n\n") };
};

export const conversationRange = (doc: Document): Range | null =>
  buildConversationPlan(doc)?.range ?? null;

/** Apply a real single-range selection over the transcript; returns the clean
 *  grouped plain text (empty when no range could be formed). */
export const selectConversationText = (doc: Document): string => {
  const plan = buildConversationPlan(doc);
  const selection = doc.getSelection();
  if (!plan || !selection) return "";
  selection.removeAllRanges();
  selection.addRange(plan.range);
  return plan.text;
};

const rangeMatchesSelection = (
  selection: Selection,
  expected: Range,
): boolean => {
  if (selection.rangeCount !== 1 || selection.isCollapsed) return false;
  const current = selection.getRangeAt(0);
  return (
    current.startContainer === expected.startContainer &&
    current.startOffset === expected.startOffset &&
    current.endContainer === expected.endContainer &&
    current.endOffset === expected.endOffset
  );
};

/** Capture-phase ⌘A and copy guards (run before Lexical's handlers). While the
 *  select-all range stays untouched, Copy writes our clean grouped plain text;
 *  as soon as the user changes selection it stands down to native copy.
 *  Returns an uninstall function like IME guard. */
export const installSelectAllGuard = (
  target: Window = window,
): (() => void) => {
  const doc = target.document;
  let activeRange: Range | null = null;
  let activeText = "";

  const clearActive = () => {
    activeRange = null;
    activeText = "";
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    const context = selectAllContextOf(event.target);
    const composer =
      context === "composer"
        ? (event.target as Element).closest(COMPOSER_SELECTOR)
        : null;
    const composerDraftText = composer?.textContent ?? "";
    const composerAllSelected = composer
      ? isComposerAllSelected(composer, doc.getSelection())
      : false;
    if (
      decideSelectAllAction(
        event,
        context,
        composerDraftText,
        composerAllSelected,
      ) !== "conversation"
    )
      return;
    const plan = buildConversationPlan(doc);
    if (!plan) return;

    event.preventDefault();
    event.stopPropagation();
    // Leave contenteditable focus first so a following ⌘C targets body and
    // never routes through Lexical's draft copy command.
    const active = doc.activeElement;
    if (active instanceof HTMLElement && active !== doc.body) active.blur();

    const selection = doc.getSelection();
    if (!selection) return;
    selection.removeAllRanges();
    selection.addRange(plan.range);
    activeRange = plan.range;
    activeText = plan.text;
  };

  const onSelectionChange = () => {
    if (!activeRange) return;
    const selection = doc.getSelection();
    if (!selection || !rangeMatchesSelection(selection, activeRange))
      clearActive();
  };

  const onCopy = (event: ClipboardEvent) => {
    if (!activeRange || !activeText || !event.clipboardData) return;
    const selection = doc.getSelection();
    if (!selection || !rangeMatchesSelection(selection, activeRange)) {
      clearActive();
      return;
    }
    event.preventDefault();
    event.clipboardData.setData("text/plain", activeText);
  };

  target.addEventListener("keydown", onKeyDown, true);
  doc.addEventListener("selectionchange", onSelectionChange);
  doc.addEventListener("copy", onCopy, true);
  return () => {
    target.removeEventListener("keydown", onKeyDown, true);
    doc.removeEventListener("selectionchange", onSelectionChange);
    doc.removeEventListener("copy", onCopy, true);
  };
};
