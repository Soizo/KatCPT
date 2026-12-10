/** Slash commands as a composer draft, not text parsed out of the message:
 * choosing a command (click, Tab or Enter in the menu) removes its /token
 * and attaches a chip. The remaining draft is the command's arguments, and
 * Send/Enter runs the command instead of sending a normal message. The menu,
 * the run row, the execution and the auto-compact trigger live beside this
 * file; the hook here composes them into one composer controller. */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FC,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import { useAui, useAuiState, type AppendMessage } from "@assistant-ui/react";
import { CommandChip } from "./command-chip";
import { type CommandRecord } from "./command-message";
import { CommandRunRow, type CommandRun } from "./command-run";
import {
  executeCommand,
  isRunnableCommand,
  threadRunningGuard,
} from "./command-execution";
import { useAutoCompact } from "./use-auto-compact";
import { useSlashMenu } from "./use-slash-menu";

export { COMMANDS, CommandGlyph } from "./command-list";
export type { CommandRun } from "./command-run";

export type ComposerCommandController = {
  hasCommand: boolean;
  compacting: boolean;
  run: CommandRun | null;
  submit: () => void;
  resend: (record: CommandRecord, previousHead: string | undefined) => void;
  stop: () => void;
  dismiss: () => void;
  chip: ReactNode;
  progress: ReactNode;
  node: ReactNode;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  onChange: (event: ChangeEvent<HTMLTextAreaElement>) => void;
  onKeyUp: () => void;
  onSelect: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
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
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const runRef = useRef<AbortController | null>(null);
  const [run, setRun] = useState<CommandRun | null>(null);
  const compacting = run?.phase === "running";
  const {
    command,
    node,
    syncToken,
    syncFromInput,
    clear: clearMenu,
    removeCommand,
    setDismissed,
  } = useSlashMenu(aui, inputRef);

  // A run belongs to its session. Switching sessions must not leave the old
  // command's progress or receipt behind in the new conversation.
  const previousThread = useRef(threadId);
  useEffect(() => {
    if (previousThread.current === threadId) return;
    previousThread.current = threadId;
    runRef.current?.abort();
    runRef.current = null;
    setRun(null);
    clearMenu();
  }, [threadId, clearMenu]);

  useAutoCompact(
    aui,
    autoCompact,
    threadId,
    isRunning,
    messageCount,
    runRef,
    setRun,
  );

  const onChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    setDismissed(false);
    if (run && run.phase !== "running") setRun(null);
    const input = event.currentTarget;
    syncToken(input.value, input.selectionStart ?? input.value.length);
  };

  const execute = useCallback(
    (record: CommandRecord, previousHead: string | undefined) =>
      executeCommand(aui, t, runRef, setRun, record, previousHead),
    [aui, t],
  );

  /** Send/Enter with a chip clears the composer, appends the command turn
   * and runs it. The conversation, not the composer, carries the progress. */
  const submit = useCallback(() => {
    const chosen = command;
    if (!chosen || runRef.current) return;
    if (!isRunnableCommand(chosen.name)) return;
    if (threadRunningGuard(aui, chosen.name, t, setRun)) return;

    const args = (
      inputRef.current?.value ?? aui.composer.getState().text
    ).trim();
    const record: CommandRecord = { name: chosen.name, args };
    const previousHead = aui.thread.getState().messages.at(-1)?.id;

    clearMenu();
    aui.composer.setText("");
    const content: AppendMessage["content"] = [
      { type: "data", name: "command", data: { name: record.name } },
      ...(args ? [{ type: "text" as const, text: args }] : []),
    ];
    aui.thread.append({
      role: "user",
      content,
      startRun: false,
    });
    execute(record, previousHead);
  }, [aui, command, clearMenu, execute, t]);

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

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    if (runRef.current) {
      event.preventDefault();
      stop();
      return;
    }
    if (!command) {
      // A normal send clears the previous command's receipt.
      setRun(null);
      return;
    }
    event.preventDefault();
    submit();
  };

  const chip = command ? (
    <CommandChip
      slot="aui_command-chip"
      name={command.name}
      onRemove={removeCommand}
      removeDisabled={compacting}
      removeLabel={t("commands.remove")}
    />
  ) : null;

  const progress = run ? (
    <CommandRunRow run={run} onStop={stop} onDismiss={dismiss} />
  ) : null;

  return {
    hasCommand: command !== null,
    compacting,
    run,
    submit,
    resend,
    stop,
    dismiss,
    chip,
    progress,
    node,
    inputRef,
    onChange,
    onKeyUp: syncFromInput,
    onSelect: syncFromInput,
    onSubmit,
  };
}
