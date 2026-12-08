/** Slash commands as a composer draft, not text parsed out of the message:
 * choosing a command (click, Tab or Enter in the menu) removes its /token
 * and attaches a chip. The remaining draft is the command's arguments, and
 * Send/Enter runs the command instead of sending a normal message. */

import {
  createContext,
  createElement,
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
import {
  InfoIcon,
  Minimize2Icon,
  SlashIcon,
  SquareIcon,
  TriangleAlertIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import {
  ComposerCommandItem,
  ComposerMenu,
  useSlashMatches,
  type ComposerCommand,
} from "@/components/assistant-ui/elements/composer";
import { ThinkingIndicator } from "@/components/assistant-ui/elements/thinking-indicator";
import { TooltipIconButton } from "@/components/assistant-ui/elements/tooltip-icon-button";
import { cn } from "@/lib/utils";
import { type CommandRecord } from "./command-message";
import { compactConversation } from "./compact";
import { modelContextWindow } from "./model-catalog";
import { readRunUsage } from "./run-usage";
import {
  isCompactionCheckpoint,
  messagesSinceCompaction,
  toModelMessages,
} from "./runtime";
import {
  compactBudget,
  estimateModelTokens,
  PROMPT_OVERHEAD_TOKENS,
} from "./token-budget";
import { waitForHeadChange } from "./thread-wait";

type SlashToken = { start: number; end: number; query: string };

export const COMMANDS: ComposerCommand[] = [
  { name: "compact", description: "", icon: Minimize2Icon },
];

/** The icon a sent command keeps when it leaves the composer. */
const commandIcon = (name: string): LucideIcon =>
  COMMANDS.find((command) => command.name === name)?.icon ?? SlashIcon;

export const CommandGlyph: FC<{ name: string; className?: string }> = ({
  name,
  className,
}) => createElement(commandIcon(name), { className });

/** A command has left the composer: it is running in the conversation, or it
 * left a receipt there. */
export type CommandRun = {
  name: string;
  phase: "running" | "error" | "notice";
  message?: string;
};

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

/** The word around the caret, only when it starts a slash token at a word
 * boundary. `/foo` in a URL or path mid-word stays plain text. */
const findToken = (value: string, caret: number): SlashToken | null => {
  let start = caret;
  while (start > 0 && !/\s/.test(value[start - 1])) start--;
  let end = caret;
  while (end < value.length && !/\s/.test(value[end])) end++;
  const word = value.slice(start, end);
  if (!word.startsWith("/")) return null;
  if (start > 0 && !/\s/.test(value[start - 1])) return null;
  return { start, end, query: word.slice(1) };
};

function useElapsedLabel(active = true): string | undefined {
  const [label, setLabel] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!active) return;
    const start = Date.now();
    setLabel("0s");
    const id = setInterval(() => {
      setLabel(`${Math.round((Date.now() - start) / 1000)}s`);
    }, 1000);
    return () => clearInterval(id);
  }, [active]);
  return active ? label : undefined;
}

const CompactingIndicator: FC = () => {
  const { t } = useTranslation();
  const elapsed = useElapsedLabel();
  return (
    <ThinkingIndicator
      label={t("commands.compact.busy")}
      elapsed={elapsed}
      className="gap-2 text-xs"
    />
  );
};

/** The command's row in the conversation: running with a stop control, or a
 * receipt after a failure, stop or an empty compact. */
const CommandRunRow: FC<{
  run: CommandRun;
  onStop: () => void;
  onDismiss: () => void;
}> = ({ run, onStop, onDismiss }) => {
  const { t } = useTranslation();
  if (run.phase === "running")
    return (
      <div
        data-slot="aui_command-run"
        role="status"
        className="flex items-center gap-2 px-2 py-1"
      >
        <CompactingIndicator />
        <TooltipIconButton
          tooltip={t("action.stop")}
          side="bottom"
          type="button"
          className="text-muted-foreground hover:text-foreground size-6"
          aria-label={t("action.stop")}
          onClick={onStop}
        >
          <SquareIcon className="size-3 fill-current" />
        </TooltipIconButton>
      </div>
    );

  const error = run.phase === "error";
  return (
    <div
      data-slot="aui_command-receipt"
      role={error ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2 px-2 py-1 text-xs",
        error ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {error ? (
        <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
      ) : (
        <InfoIcon className="mt-0.5 size-3.5 shrink-0" />
      )}
      <span className="min-w-0 flex-1">{run.message}</span>
      <TooltipIconButton
        tooltip={t("action.close")}
        side="bottom"
        type="button"
        className="size-5 shrink-0"
        aria-label={t("action.close")}
        onClick={onDismiss}
      >
        <XIcon className="size-3" />
      </TooltipIconButton>
    </div>
  );
};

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
  const tokenRef = useRef<SlashToken | null>(null);
  const runRef = useRef<AbortController | null>(null);
  const autoTried = useRef<string | null>(null);
  const [command, setCommand] = useState<ComposerCommand | null>(null);
  const [token, setToken] = useState<SlashToken | null>(null);
  const [highlighted, setHighlighted] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [run, setRun] = useState<CommandRun | null>(null);
  const compacting = run?.phase === "running";

  const matches = useSlashMatches(token ? `/${token.query}` : "", COMMANDS);
  const open = !command && !dismissed && token !== null && matches.length > 0;
  const active = matches.length
    ? ((highlighted % matches.length) + matches.length) % matches.length
    : 0;

  // A run belongs to its session. Switching sessions must not leave the old
  // command's progress or receipt behind in the new conversation.
  const previousThread = useRef(threadId);
  useEffect(() => {
    if (previousThread.current === threadId) return;
    previousThread.current = threadId;
    runRef.current?.abort();
    runRef.current = null;
    setRun(null);
    setCommand(null);
    setToken(null);
    tokenRef.current = null;
    setDismissed(false);
    setHighlighted(0);
  }, [threadId]);

  // The provider reports the exact prompt it just saw. Once a turn settles
  // and that prompt outgrows the working budget, compact before the next
  // turn grows it further. The manual /compact path owns the same run state,
  // so the composer shows the same indicator and Stop control.
  useEffect(() => {
    if (!autoCompact || isRunning || !threadId || runRef.current) return;
    const state = aui.thread.getState();
    if (state.isRunning) return;
    const last = state.messages.at(-1);
    if (!last || last.role !== "assistant" || last.status?.type !== "complete")
      return;
    if (isCompactionCheckpoint(last) || autoTried.current === last.id) return;

    const config = aui.modelContext.getModelContext().config as
      { providerId?: string; modelId?: string; modelName?: string } | undefined;
    const providerId = config?.providerId;
    const modelId = config?.modelId ?? config?.modelName;
    const window =
      providerId && modelId
        ? modelContextWindow(providerId, modelId)
        : undefined;
    const usage = readRunUsage(threadId);
    const tokens =
      usage?.inputTokens ??
      estimateModelTokens(
        toModelMessages(messagesSinceCompaction(state.messages)),
      ) + PROMPT_OVERHEAD_TOKENS;
    if (tokens < compactBudget(window)) return;

    autoTried.current = last.id;
    const controller = new AbortController();
    runRef.current = controller;
    setRun({ name: "compact", phase: "running" });
    const settle = (next: CommandRun | null) => {
      if (runRef.current !== controller) return;
      runRef.current = null;
      setRun(next);
    };
    void compactConversation(aui, "", controller.signal)
      .then((result) => {
        settle(
          result.ok
            ? null
            : { name: "compact", phase: "error", message: result.message },
        );
      })
      .catch((error) => {
        settle({
          name: "compact",
          phase: "error",
          message: error instanceof Error ? error.message : String(error),
        });
      });
  }, [aui, autoCompact, isRunning, messageCount, threadId]);

  const syncToken = useCallback(
    (value: string, caret: number) => {
      const previous = tokenRef.current;
      const next = command ? null : findToken(value, caret);
      if (
        previous?.start === next?.start &&
        previous?.end === next?.end &&
        previous?.query === next?.query
      )
        return;
      tokenRef.current = next;
      setToken(next);
      if (!next || next.query !== previous?.query) setHighlighted(0);
    },
    [command],
  );

  const onChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    setDismissed(false);
    if (run && run.phase !== "running") setRun(null);
    const input = event.currentTarget;
    syncToken(input.value, input.selectionStart ?? input.value.length);
  };

  const syncFromInput = () => {
    const input = inputRef.current;
    if (input)
      syncToken(input.value, input.selectionStart ?? input.value.length);
  };

  /** Click, Tab and Enter in the menu all attach the command here. */
  const attach = useCallback(
    (chosen: ComposerCommand) => {
      const found = tokenRef.current;
      if (!found) return;
      const value = inputRef.current?.value ?? aui.composer.getState().text;
      const before = value.slice(0, found.start);
      const after = value.slice(found.end);
      const joiner =
        before && after && !/\s$/.test(before) && !/^\s/.test(after) ? " " : "";
      aui.composer.setText(before + joiner + after);
      setCommand(chosen);
      setToken(null);
      tokenRef.current = null;
      setDismissed(false);
      setHighlighted(0);
      requestAnimationFrame(() => {
        const input = inputRef.current;
        if (!input) return;
        input.focus();
        const caret = before.length + joiner.length;
        input.setSelectionRange(caret, caret);
      });
    },
    [aui],
  );

  /** Run a command once its turn has landed. The caller passes the head that
   * was current before appending, so the run waits for its own turn instead of
   * the previous tail. Updating a sent command comes through here too. */
  const execute = useCallback(
    (record: CommandRecord, previousHead: string | undefined) => {
      if (record.name !== "compact") return;
      if (runRef.current) return;
      if (aui.thread.getState().isRunning) {
        setRun({
          name: record.name,
          phase: "error",
          message: t("commands.compact.running"),
        });
        return;
      }

      const controller = new AbortController();
      runRef.current = controller;
      setRun({ name: record.name, phase: "running" });

      const settle = (next: CommandRun | null) => {
        if (runRef.current !== controller) return;
        runRef.current = null;
        setRun(next);
      };
      const stopped = () =>
        settle({
          name: record.name,
          phase: "notice",
          message: t("commands.compact.stopped"),
        });

      void waitForHeadChange(aui, previousHead)
        .then(() => compactConversation(aui, record.args, controller.signal))
        .then((result) => {
          if (controller.signal.aborted) {
            stopped();
            return;
          }
          if (result.ok) {
            settle(
              result.changed
                ? null
                : {
                    name: record.name,
                    phase: "notice",
                    message: t("commands.compact.nothing"),
                  },
            );
            return;
          }
          settle({
            name: record.name,
            phase: "error",
            message: result.message,
          });
        })
        .catch((error) => {
          if (controller.signal.aborted) {
            stopped();
            return;
          }
          settle({
            name: record.name,
            phase: "error",
            message: error instanceof Error ? error.message : String(error),
          });
        });
    },
    [aui, t],
  );

  /** Send/Enter with a chip clears the composer, appends the command turn
   * and runs it. The conversation, not the composer, carries the progress. */
  const submit = useCallback(() => {
    const chosen = command;
    if (!chosen || runRef.current) return;
    if (chosen.name !== "compact") return;
    if (aui.thread.getState().isRunning) {
      setRun({
        name: chosen.name,
        phase: "error",
        message: t("commands.compact.running"),
      });
      return;
    }

    const args = (
      inputRef.current?.value ?? aui.composer.getState().text
    ).trim();
    const record: CommandRecord = { name: chosen.name, args };
    const previousHead = aui.thread.getState().messages.at(-1)?.id;

    setCommand(null);
    setToken(null);
    tokenRef.current = null;
    setDismissed(false);
    setHighlighted(0);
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
  }, [aui, command, execute, t]);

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

  const removeCommand = () => {
    setCommand(null);
    setToken(null);
    tokenRef.current = null;
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || !target.closest(".aui-composer-root"))
        return;
      const chosen = matches[active];
      const consume = () => {
        event.preventDefault();
        event.stopPropagation();
      };

      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        consume();
        setHighlighted(active + (event.key === "ArrowDown" ? 1 : -1));
        return;
      }
      if (event.key === "Escape") {
        consume();
        setDismissed(true);
        return;
      }
      if (!chosen) return;
      if (event.key === "Tab" || event.key === "Enter") {
        consume();
        attach(chosen);
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [active, attach, matches, open]);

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
    <div
      data-slot="aui_command-chip"
      className="border-foreground/10 bg-muted/40 inline-flex w-fit items-center gap-1.5 rounded-lg border px-2 py-1 text-xs"
    >
      <command.icon className="text-muted-foreground size-3.5 shrink-0" />
      <span className="font-medium">/{command.name}</span>
      <button
        type="button"
        onClick={removeCommand}
        disabled={compacting}
        aria-label={t("commands.remove")}
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 rounded outline-none focus-visible:ring-1 disabled:opacity-40"
      >
        <XIcon className="size-3" />
      </button>
    </div>
  ) : null;

  const node = (
    <ComposerMenu open={open} style={{ width: "max-content" }}>
      {matches.map((item, index) => (
        <ComposerCommandItem
          key={item.name}
          command={item}
          active={index === active}
          hint="⇥"
          onMouseMove={() => setHighlighted(index)}
          onClick={() => attach(item)}
        />
      ))}
    </ComposerMenu>
  );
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
