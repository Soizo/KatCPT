/** The app's Lexical composer plugins: plain-text clipboard, attachment
 *  paste/drop, and the Enter interceptions the native textarea composer used
 *  to own (command submit, compaction stop, mid-run interrupt send). They ride
 *  as children of LexicalComposerInput, inside its editor context. */

import { useEffect, type FC } from "react";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import {
  $getSelection,
  $isNodeSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_CRITICAL,
  COPY_COMMAND,
  CUT_COMMAND,
  DROP_COMMAND,
  KEY_ENTER_COMMAND,
  PASTE_COMMAND,
} from "lexical";
import { mergeRegister } from "@lexical/utils";
import { INTERNAL, useAui } from "@assistant-ui/react";
import { isCompositionKey } from "@assistant-ui/core/internal";
import { useComposerCommandController } from "./commands";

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
 *  emoji characters and directive tokens included, which a DOM serialization
 *  would miss. The document-level interceptor in window-effects stands down
 *  on the prevented event. */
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

/** The main composer's Enter: the popover keeps priority (Enter selects the
 *  highlighted command), then the controller intercepts — a compaction stops,
 *  a command draft runs, a mid-run send interrupts — and a plain send goes
 *  through the runtime. Mirrors the native textarea semantics: Shift+Enter
 *  is a newline, Cmd/Ctrl+Shift+Enter steers the queue, and in enter mode
 *  Cmd/Ctrl+Enter sends like plain Enter. */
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
