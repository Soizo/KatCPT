/** Slash commands as a composer draft, not text parsed out of the message:
 * the native trigger menu inserts an inline `/name` directive chip, and the
 * draft text keeps that token, so a leading known command runs instead of
 * sending a normal message. The run row, the execution and the auto-compact
 * trigger live beside this file; the hook here composes them into one
 * composer controller. */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type FC,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { useAui, useAuiState, type AppendMessage } from "@assistant-ui/react";
import { commandDraftOf, type CommandRecord } from "./command-message";
import { CommandRunRow, type CommandRun } from "./command-run";
import {
  executeCommand,
  isRunnableCommand,
  threadRunningGuard,
} from "./command-execution";
import { COMMANDS } from "./command-list";
import { interruptAndSend, isInterruptSend } from "./interrupt-send";
import { useAutoCompact } from "./use-auto-compact";

export { COMMANDS, CommandGlyph } from "./command-list";
export type { CommandRun } from "./command-run";

const NAMES = COMMANDS.map((command) => command.name);

export type ComposerCommandController = {
  hasCommand: boolean;
  compacting: boolean;
  run: CommandRun | null;
  submit: () => void;
  resend: (record: CommandRecord, previousHead: string | undefined) => void;
  stop: () => void;
  dismiss: () => void;
  progress: ReactNode;
  /** The Enter/Send interception: a running compaction stops, a command
   *  draft runs, a plain mid-run send interrupts. True when the caller must
   *  not send normally; a normal send also clears the previous receipt. */
  interceptSend: () => boolean;
};

const ComposerCommandContext = createContext<ComposerCommandController | null>(
  null,
);

export const useComposerCommandController = () =>
  useContext(ComposerCommandContext);

export const ComposerCommandProvider = ComposerCommandContext.Provider;

export const ComposerCommandProgress: FC = () => {
  const commands = useComposerCommandController();
  return commands?.progress ?? null;
};

export function useSlashCommands(
  autoCompact = true,
): ComposerCommandController {
  const { t } = useTranslation();
  const aui = useAui();
  const threadId = useAuiState((state) => state.threadListItem?.id);
  const isRunning = useAuiState((state) => state.thread.isRunning);
  const messageCount = useAuiState((state) => state.thread.messages.length);
  const text = useAuiState((state) => state.composer.text);
  const runRef = useRef<AbortController | null>(null);
  const [run, setRun] = useState<CommandRun | null>(null);
  const compacting = run?.phase === "running";
  const hasCommand = commandDraftOf(text, NAMES) !== undefined;

  // A run belongs to its session. Switching sessions must not leave the old
  // command's progress or receipt behind in the new conversation.
  const previousThread = useRef(threadId);
  useEffect(() => {
    if (previousThread.current === threadId) return;
    previousThread.current = threadId;
    runRef.current?.abort();
    runRef.current = null;
    setRun(null);
  }, [threadId]);

  // Typing clears the previous command's receipt, the same as a normal send.
  // Deliberately keyed on the draft only: a receipt that lands without typing
  // stays until the next keystroke or send.
  useEffect(() => {
    if (run && run.phase !== "running") setRun(null);
  }, [text]);

  useAutoCompact(
    aui,
    autoCompact,
    threadId,
    isRunning,
    messageCount,
    runRef,
    setRun,
  );

  const execute = useCallback(
    (record: CommandRecord, previousHead: string | undefined) =>
      executeCommand(aui, t, runRef, setRun, record, previousHead),
    [aui, t],
  );

  /** Send/Enter with a command draft clears the composer, appends the
   * command turn and runs it. The conversation, not the composer, carries the
   * progress. */
  const submit = useCallback(() => {
    const chosen = commandDraftOf(aui.composer.getState().text, NAMES);
    if (!chosen || runRef.current) return;
    if (!isRunnableCommand(chosen.name)) return;
    if (threadRunningGuard(aui, chosen.name, t, setRun)) return;

    const previousHead = aui.thread.getState().messages.at(-1)?.id;
    aui.composer.setText("");
    const content: AppendMessage["content"] = [
      { type: "data", name: "command", data: { name: chosen.name } },
      ...(chosen.args ? [{ type: "text" as const, text: chosen.args }] : []),
    ];
    aui.thread.append({
      role: "user",
      content,
      startRun: false,
    });
    execute(chosen, previousHead);
  }, [aui, execute, t]);

  /** Edit-then-Update on a sent command: the caller appends the edited turn,
   * then reruns it with the same progress row as a fresh send. */
  const resend = useCallback(
    (record: CommandRecord, previousHead: string | undefined) => {
      execute(record, previousHead);
    },
    [execute],
  );

  const stop = useCallback(() => {
    const controller = runRef.current;
    if (!controller) return;
    controller.abort();
    runRef.current = null;
    setRun((current) =>
      current
        ? {
            ...current,
            phase: "notice",
            message: t("commands.compact.stopped"),
          }
        : current,
    );
  }, [t]);

  const dismiss = useCallback(() => {
    if (runRef.current) return;
    setRun(null);
  }, []);

  const interceptSend = useCallback((): boolean => {
    if (runRef.current) {
      stop();
      return true;
    }
    if (commandDraftOf(aui.composer.getState().text, NAMES)) {
      submit();
      return true;
    }
    // A normal send clears the previous command's receipt.
    setRun(null);
    if (
      isInterruptSend({
        thread: aui.thread.getState(),
        composer: aui.composer.getState(),
      })
    ) {
      interruptAndSend(aui);
      return true;
    }
    return false;
  }, [aui, stop, submit]);

  const progress = run ? (
    <CommandRunRow run={run} onStop={stop} onDismiss={dismiss} />
  ) : null;

  return {
    hasCommand,
    compacting,
    run,
    submit,
    resend,
    stop,
    dismiss,
    progress,
    interceptSend,
  };
}
