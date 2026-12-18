/** Slash commands as a composer draft, not text parsed out of the message:
 * the native trigger menu inserts an inline `/name` directive chip, and the
 * draft text keeps that token, so a leading known command runs instead of
 * sending a normal message. The per-session run registry lives in
 * command-runs.ts; the hook here composes execution, compaction, resend and
 * the queued drafts into one composer controller. */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  type FC,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import {
  useAui,
  useAuiState,
  type AppendMessage,
  type CreateAttachment,
} from "@assistant-ui/react";
import { commandDraftOf, type CommandRecord } from "./command-message";
import { CommandRunRow, type CommandRun } from "./command-run";
import {
  executeCommand,
  isRunnableCommand,
  noMemoryGuard,
  threadRunningGuard,
} from "./command-execution";
import {
  cancelCommandRun,
  clearCommandRun,
  getCommandClient,
  hasActiveCommandRun,
  queueCommandDraft,
  restoreCommandDraft,
  setCommandClient,
  takeNextCommandDraft,
  useCommandRun,
} from "./command-runs";
import { COMMANDS } from "./command-list";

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
  /** The Enter/Send interception: a command draft runs, a plain draft sent
   *  while compaction runs is queued for after it. True when the caller must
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

export function useSlashCommands(): ComposerCommandController {
  const { t } = useTranslation();
  const aui = useAui();
  const sessionId = useAuiState(
    (state) => state.threadListItem?.remoteId ?? state.threadListItem?.id,
  );
  const text = useAuiState((state) => state.composer.text);
  const entry = useCommandRun(sessionId);
  const run = entry?.run ?? null;
  const compacting = run?.phase === "running";
  const hasCommand = commandDraftOf(text, NAMES) !== undefined;

  useEffect(() => {
    setCommandClient(aui);
    return () => {
      if (getCommandClient() === aui) setCommandClient(undefined);
    };
  }, [aui]);

  const sessionRef = useRef(sessionId);
  useEffect(() => {
    sessionRef.current = sessionId;
  }, [sessionId]);

  // Typing clears the previous command's receipt, the same as a normal send.
  // Deliberately keyed on the draft only: a receipt that lands without typing
  // stays until the next keystroke or send.
  useEffect(() => {
    if (sessionId && !compacting && run && run.phase !== "running")
      clearCommandRun(sessionId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const flushing = useRef(false);
  const flushPending = useCallback(async () => {
    if (flushing.current) return;
    flushing.current = true;
    try {
      while (sessionRef.current && !hasActiveCommandRun(sessionRef.current)) {
        const id = sessionRef.current;
        const draft = takeNextCommandDraft(id);
        if (draft === undefined) break;
        if (sessionRef.current !== id) {
          restoreCommandDraft(id, draft);
          break;
        }
        aui.composer.setText(draft.text);
        for (const attachment of draft.attachments)
          await aui.composer.addAttachment(attachment);
        aui.composer.send();
      }
    } finally {
      flushing.current = false;
    }
  }, [aui]);

  // Drafts queued while compaction ran flush once the run settles or stops,
  // but only while their session is the one displayed. If the user switched
  // away, they stay queued until that session becomes main again.
  const pendingCount = entry?.pending.length ?? 0;
  useEffect(() => {
    if (!sessionId || compacting || pendingCount === 0) return;
    void flushPending();
  }, [compacting, pendingCount, sessionId, flushPending]);

  const execute = useCallback(
    (record: CommandRecord, previousHead: string | undefined) =>
      executeCommand(aui, t, sessionId, record, previousHead),
    [aui, sessionId, t],
  );

  /** Send/Enter with a command draft clears the composer, appends the
   * command turn and runs it. The conversation, not the composer, carries the
   * progress. */
  const submit = useCallback(() => {
    const chosen = commandDraftOf(aui.composer.getState().text, NAMES);
    if (!chosen || !sessionId || hasActiveCommandRun(sessionId)) return;
    if (!isRunnableCommand(chosen.name)) return;
    if (noMemoryGuard(sessionId, chosen.name, t)) return;
    if (threadRunningGuard(aui, sessionId, chosen.name, t)) return;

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
  }, [aui, execute, sessionId, t]);

  /** Edit-then-Update on a sent command: the caller appends the edited turn,
   * then reruns it with the same progress row as a fresh send. */
  const resend = useCallback(
    (record: CommandRecord, previousHead: string | undefined) => {
      execute(record, previousHead);
    },
    [execute],
  );

  const stop = useCallback(() => {
    if (!sessionId) return;
    cancelCommandRun(sessionId, t("commands.compact.stopped"));
  }, [sessionId, t]);

  const dismiss = useCallback(() => {
    if (!sessionId || hasActiveCommandRun(sessionId)) return;
    clearCommandRun(sessionId);
  }, [sessionId]);

  const interceptSend = useCallback((): boolean => {
    const composer = aui.composer.getState();
    if (commandDraftOf(composer.text, NAMES)) {
      submit();
      return true;
    }
    if (sessionId && hasActiveCommandRun(sessionId)) {
      // Only settled attachments ride the queue; a still-preparing one takes
      // the normal send path, which waits for it.
      const attachments: CreateAttachment[] = [];
      for (const attachment of composer.attachments) {
        if (attachment.status.type !== "complete") return false;
        attachments.push({
          type: attachment.type,
          name: attachment.name,
          ...(attachment.contentType
            ? { contentType: attachment.contentType }
            : {}),
          content: attachment.content ?? [],
        });
      }
      if (composer.text.trim() || attachments.length) {
        queueCommandDraft(sessionId, { text: composer.text, attachments });
        aui.composer.setText("");
        if (attachments.length) void aui.composer.clearAttachments();
      }
      return true;
    }
    // A normal send clears the previous command's receipt.
    if (sessionId) clearCommandRun(sessionId);
    return false;
  }, [aui, sessionId, submit]);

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
