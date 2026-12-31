/** The app's Lexical composer plugins: plain-text clipboard, attachment
 *  paste/drop, and the Enter interceptions the native textarea composer used
 *  to own (command submit and the queue-steer hotkey). They ride as children
 *  of LexicalComposerInput, inside its editor context. */

import { useEffect, useRef, type FC } from "react";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import {
  $getRoot,
  $getSelection,
  $isElementNode,
  $isNodeSelection,
  $isRangeSelection,
  $isTextNode,
  COMMAND_PRIORITY_CRITICAL,
  COPY_COMMAND,
  CUT_COMMAND,
  DROP_COMMAND,
  KEY_ENTER_COMMAND,
  PASTE_COMMAND,
  type EditorState,
} from "lexical";
import { mergeRegister } from "@lexical/utils";
import { INTERNAL, useAui, useAuiState } from "@assistant-ui/react";
import { $isDirectiveNode } from "@assistant-ui/react-lexical";
import { isCompositionKey } from "@assistant-ui/core/internal";
import { useComposerCommandController } from "./commands";
import { resolveCaretOffset } from "./composer-caret";
import { formatQuoteAppend, QUOTE_REQUEST_EVENT } from "./quote";

/** The selected content as plain text, or null for an empty selection.
 *  Node selections (a clicked chip) copy their directive text too. */
const $selectionText = (): string | null => {
  const selection = $getSelection();
  if ($isRangeSelection(selection))
    return selection.isCollapsed() ? null : selection.getTextContent();
  if ($isNodeSelection(selection)) {
    const nodes = selection.getNodes();
    return nodes.length
      ? nodes.map((node) => node.getTextContent()).join("")
      : null;
  }
  return null;
};

/** Selection copy writes plain text only (the app clipboard contract).
 *  Lexical's own copy handler also puts text/html on the pasteboard, so this
 *  takes the command at critical priority and writes the node-based text —
 *  directive tokens included, which a DOM serialization would miss. The
 *  document-level interceptor in window-effects stands down on the prevented
 *  event. */
export const ClipboardPlugin: FC = () => {
  const [editor] = useLexicalComposerContext();
  useEffect(
    () =>
      mergeRegister(
        editor.registerCommand(
          COPY_COMMAND,
          (event) => {
            if (!event || !("clipboardData" in event) || !event.clipboardData)
              return false;
            const text = $selectionText();
            if (text === null) return false;
            event.preventDefault();
            event.clipboardData.setData("text/plain", text);
            return true;
          },
          COMMAND_PRIORITY_CRITICAL,
        ),
        editor.registerCommand(
          CUT_COMMAND,
          (event) => {
            if (!event || !("clipboardData" in event) || !event.clipboardData)
              return false;
            const text = $selectionText();
            if (text === null) return false;
            event.preventDefault();
            event.clipboardData.setData("text/plain", text);
            const selection = $getSelection();
            if ($isRangeSelection(selection)) selection.removeText();
            else if ($isNodeSelection(selection))
              for (const node of selection.getNodes()) node.remove();
            return true;
          },
          COMMAND_PRIORITY_CRITICAL,
        ),
      ),
    [editor],
  );
  return null;
};

/** Pasted files become attachments, the same path the native input owned.
 *  File drops are claimed by the composer's AttachmentDropzone in the capture
 *  phase; the drop command is consumed here so Lexical does not also insert
 *  drag text at the caret. */
export const AttachmentPlugin: FC = () => {
  const [editor] = useLexicalComposerContext();
  const aui = useAui();
  useEffect(
    () =>
      mergeRegister(
        editor.registerCommand(
          PASTE_COMMAND,
          (event) => {
            const clipboardData =
              event && "clipboardData" in event ? event.clipboardData : null;
            const files = clipboardData?.files;
            if (!files || files.length === 0) return false;
            if (!aui.thread.getState().capabilities.attachments) return false;
            event.preventDefault();
            for (const file of Array.from(files))
              void aui.composer.addAttachment(file).catch(() => {});
            return true;
          },
          COMMAND_PRIORITY_CRITICAL,
        ),
        editor.registerCommand(
          DROP_COMMAND,
          (event) => {
            if (!event?.dataTransfer?.types.includes("Files")) return false;
            event.preventDefault();
            return true;
          },
          COMMAND_PRIORITY_CRITICAL,
        ),
      ),
    [editor, aui],
  );
  return null;
};

const SYNC_TAG = "aui-sync";
const RESTORE_TAG = "katcpt-session-focus";
const caretOffsets = new Map<string, number>();

/** The draft text the editor currently holds, joined the same way the runtime
 *  offset counts it: paragraphs separated by newlines, directive chips by
 *  their serialized token text. */
const editorDraftText = (editorState: EditorState): string =>
  editorState.read(() => {
    let text = "";
    let lineIndex = 0;
    for (const paragraph of $getRoot().getChildren()) {
      if (!$isElementNode(paragraph)) continue;
      if (lineIndex > 0) text += "\n";
      lineIndex++;
      for (const child of paragraph.getChildren())
        text += child.getTextContent();
    }
    return text;
  });

/** The collapsed caret as a character offset in the serialized draft. The
 *  package's runtimeOffset helper exists but its exports map does not expose
 *  that subpath, so keep the same mapping locally. */
const $collapsedRuntimeOffset = (): number | undefined => {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return;
  const anchor = selection.anchor;
  let offset = 0;
  const paragraphs = $getRoot().getChildren();
  for (let i = 0; i < paragraphs.length; i++) {
    const paragraph = paragraphs[i];
    if (!$isElementNode(paragraph)) continue;
    if (anchor.type === "element" && anchor.key === paragraph.getKey()) {
      const children = paragraph.getChildren();
      const childIndex = Math.min(anchor.offset, children.length);
      for (let c = 0; c < childIndex; c++)
        offset += children[c].getTextContent().length;
      return offset;
    }
    for (const child of paragraph.getChildren()) {
      if (anchor.key === child.getKey())
        return offset + (anchor.type === "text" ? anchor.offset : 0);
      offset += child.getTextContent().length;
    }
    if (i < paragraphs.length - 1) offset += 1;
  }
};

/** Inverse of `$collapsedRuntimeOffset`: place a collapsed caret at a character
 *  offset in the serialized draft. */
const $selectRuntimeOffset = (offset: number) => {
  let remaining = offset;
  const paragraphs = $getRoot().getChildren();
  for (let i = 0; i < paragraphs.length; i++) {
    const paragraph = paragraphs[i];
    if (!$isElementNode(paragraph)) continue;
    const children = paragraph.getChildren();
    if (children.length === 0 && remaining === 0) {
      paragraph.select(0, 0);
      return;
    }
    for (const child of children) {
      const length = child.getTextContent().length;
      if ($isDirectiveNode(child)) {
        if (remaining === 0) {
          const index = child.getIndexWithinParent();
          paragraph.select(index, index);
          return;
        }
        if (remaining < length) {
          const index = child.getIndexWithinParent();
          const side = remaining * 2 <= length ? index : index + 1;
          paragraph.select(side, side);
          return;
        }
        remaining -= length;
        continue;
      }
      if ($isTextNode(child)) {
        if (remaining <= length) {
          child.select(remaining, remaining);
          return;
        }
        remaining -= length;
        continue;
      }
      if (remaining < length) {
        const index = child.getIndexWithinParent();
        paragraph.select(index, index);
        return;
      }
      remaining -= length;
    }
    if (i < paragraphs.length - 1) {
      if (remaining === 0) {
        paragraph.selectEnd();
        return;
      }
      remaining -= 1;
    } else if (remaining === 0) {
      paragraph.selectEnd();
      return;
    }
  }
  $getRoot().selectEnd();
};

/** Focus the composer and restore its caret when the displayed session changes.
 *  The caret is remembered per session as the user edits; a session never
 *  edited lands at the end of its draft. Restore waits for the runtime's
 *  content sync to land the new draft in the editor first. */
export const SessionFocusPlugin: FC = () => {
  const [editor] = useLexicalComposerContext();
  const sessionId = useAuiState(
    (s) => s.threadListItem.remoteId ?? s.threadListItem.id,
  );
  const draftText = useAuiState((s) => s.composer.text);
  const sessionIdRef = useRef(sessionId);
  const draftTextRef = useRef(draftText);
  const lastSessionRef = useRef(sessionId);
  const pendingRef = useRef<{
    sessionId: string;
    saved: number | undefined;
  } | null>(null);
  const restoringRef = useRef(false);

  useEffect(() => {
    sessionIdRef.current = sessionId;
    draftTextRef.current = draftText;
    if (lastSessionRef.current === sessionId) return;
    lastSessionRef.current = sessionId;
    pendingRef.current = {
      sessionId,
      saved: caretOffsets.get(sessionId),
    };
  }, [sessionId, draftText]);

  useEffect(() => {
    const applyPending = () => {
      const pending = pendingRef.current;
      if (!pending || pending.sessionId !== sessionIdRef.current) return;
      if (editor.isComposing()) return;
      if (editorDraftText(editor.getEditorState()) !== draftTextRef.current)
        return;
      pendingRef.current = null;
      const saved = pending.saved;
      restoringRef.current = true;
      editor.focus();
      editor.update(
        () => {
          $selectRuntimeOffset(
            resolveCaretOffset(saved, draftTextRef.current.length),
          );
        },
        {
          tag: RESTORE_TAG,
          onUpdate: () => {
            restoringRef.current = false;
          },
        },
      );
    };

    const root = editor.getRootElement();
    const onCompositionEnd = () => {
      if (pendingRef.current) queueMicrotask(applyPending);
    };
    root?.addEventListener("compositionend", onCompositionEnd);

    return mergeRegister(
      () => root?.removeEventListener("compositionend", onCompositionEnd),
      editor.registerUpdateListener(({ editorState, tags }) => {
        if (tags.has(SYNC_TAG)) {
          const pending = pendingRef.current;
          if (
            pending &&
            pending.sessionId === sessionIdRef.current &&
            !editor.isComposing() &&
            editorDraftText(editorState) === draftTextRef.current
          )
            queueMicrotask(applyPending);
          return;
        }
        if (tags.has(RESTORE_TAG) || restoringRef.current) return;
        const offset = editorState.read(() => $collapsedRuntimeOffset());
        if (offset !== undefined)
          caretOffsets.set(sessionIdRef.current, offset);
      }),
    );
  }, [editor]);

  return null;
};

/** The main composer's Enter: the popover keeps priority (Enter selects the
 *  highlighted command), then the controller intercepts a command draft or a
 *  send queued behind compaction, and a plain send goes through the runtime,
 *  whose native queue holds it mid-run. Mirrors the native textarea semantics:
 *  Shift+Enter is a newline, Cmd/Ctrl+Shift+Enter steers the queue, and in
 *  enter mode Cmd/Ctrl+Enter sends like plain Enter. */
export const ComposerSubmitPlugin: FC = () => {
  const [editor] = useLexicalComposerContext();
  const aui = useAui();
  const commands = useComposerCommandController();
  const registry = INTERNAL.useComposerInputPluginRegistryOptional();

  useEffect(
    () =>
      editor.registerCommand(
        KEY_ENTER_COMMAND,
        (event) => {
          if (!event || isCompositionKey(event)) return false;
          if (registry)
            for (const plugin of registry.getPlugins())
              if (plugin.handleKeyDown(event)) return true;

          const thread = aui.thread.getState();
          if (event.shiftKey && (event.ctrlKey || event.metaKey)) {
            if (thread.capabilities.queue && aui.composer.getState().canSend) {
              event.preventDefault();
              aui.composer.send({ steer: true });
              return true;
            }
            return false;
          }
          if (event.shiftKey) return false;
          if (
            thread.isRunning &&
            !thread.capabilities.queue &&
            thread.voice === undefined
          )
            return false;

          event.preventDefault();
          if (!commands?.interceptSend()) aui.composer.send();
          return true;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    [editor, aui, commands, registry],
  );
  return null;
};

/** Appends a quoted selection (from the floating pill or the Luma selection
 *  context menu) to the main composer draft and focuses the composer once
 *  SyncPlugin has applied the external setText (SYNC_TAG). */
export const QuotePlugin: FC = () => {
  const [editor] = useLexicalComposerContext();
  const aui = useAui();
  const pendingFocusRef = useRef(false);
  const focusFrameRef = useRef<number | null>(null);

  useEffect(() => {
    const onQuote = (event: Event) => {
      const selection = (event as CustomEvent<unknown>).detail;
      if (typeof selection !== "string" || !selection.trim()) return;
      const next = formatQuoteAppend(aui.composer.getState().text, selection);
      pendingFocusRef.current = true;
      aui.composer.setText(next);
    };
    window.addEventListener(QUOTE_REQUEST_EVENT, onQuote);
    return () => {
      window.removeEventListener(QUOTE_REQUEST_EVENT, onQuote);
      if (focusFrameRef.current !== null) {
        cancelAnimationFrame(focusFrameRef.current);
      }
    };
  }, [aui]);

  // Focus on the next frame: after SyncPlugin's editor.update commits and after
  // a closing context menu's microtask focus-return has run, before paint.
  useEffect(
    () =>
      editor.registerUpdateListener(({ tags }) => {
        if (!pendingFocusRef.current || !tags.has(SYNC_TAG)) return;
        pendingFocusRef.current = false;
        if (focusFrameRef.current !== null)
          cancelAnimationFrame(focusFrameRef.current);
        focusFrameRef.current = requestAnimationFrame(() => {
          focusFrameRef.current = null;
          if (!editor.isComposing()) editor.focus();
        });
      }),
    [editor],
  );

  return null;
};

/** The user editor submits on Cmd/Ctrl+Enter through its own fork-and-append
 *  path, never the runtime send; the input's submitMode stays "none". */
export const EditSubmitPlugin: FC<{ onSubmit: () => void }> = ({
  onSubmit,
}) => {
  const [editor] = useLexicalComposerContext();
  useEffect(
    () =>
      editor.registerCommand(
        KEY_ENTER_COMMAND,
        (event) => {
          if (!event || isCompositionKey(event) || event.shiftKey) return false;
          if (!(event.ctrlKey || event.metaKey)) return false;
          event.preventDefault();
          onSubmit();
          return true;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    [editor, onSubmit],
  );
  return null;
};
