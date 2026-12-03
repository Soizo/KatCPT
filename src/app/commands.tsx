/** Slash commands as a composer draft, not text parsed out of the message:
 * choosing a command (click, Tab or Enter in the menu) removes its /token
 * and attaches a chip. The remaining draft is the command's arguments, and
 * Send/Enter runs the command instead of sending a normal message. */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FC,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import { useAui } from "@assistant-ui/react";
import { Minimize2Icon, XIcon } from "lucide-react";
import {
  ComposerCommandItem,
  ComposerMenu,
  useSlashMatches,
  type ComposerCommand,
} from "@/components/assistant-ui/elements/composer";
import { ThinkingIndicator } from "@/components/assistant-ui/elements/thinking-indicator";
import { compactConversation } from "./compact";

type SlashToken = { start: number; end: number; query: string };

export type ComposerCommandController = {
  hasCommand: boolean;
  compacting: boolean;
  submit: () => void;
  stop: () => void;
  chip: ReactNode;
  indicator: ReactNode;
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

function useElapsedLabel(): string | undefined {
  const [label, setLabel] = useState<string | undefined>(undefined);
  useEffect(() => {
    const start = Date.now();
    const id = setInterval(() => {
      setLabel(`${Math.round((Date.now() - start) / 1000)}s`);
    }, 1000);
    return () => clearInterval(id);
  }, []);
  return label;
}

const CompactingIndicator: FC = () => {
  const { t } = useTranslation();
  const elapsed = useElapsedLabel();
  return (
    <ThinkingIndicator
      label={t("commands.compact.busy")}
      elapsed={elapsed}
      className="gap-2 px-2.5 py-1 text-xs"
    />
  );
};

export function useSlashCommands(): ComposerCommandController {
  const { t } = useTranslation();
  const aui = useAui();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const tokenRef = useRef<SlashToken | null>(null);
  const compactingRef = useRef<AbortController | null>(null);
  const [command, setCommand] = useState<ComposerCommand | null>(null);
  const [token, setToken] = useState<SlashToken | null>(null);
  const [highlighted, setHighlighted] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [compacting, setCompacting] = useState(false);

  const commands = useMemo<ComposerCommand[]>(
    () => [{ name: "compact", description: "", icon: Minimize2Icon }],
    [],
  );
  const matches = useSlashMatches(token ? `/${token.query}` : "", commands);
  const open = !command && !dismissed && token !== null && matches.length > 0;
  const active = matches.length
    ? ((highlighted % matches.length) + matches.length) % matches.length
    : 0;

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

  /** Send/Enter with a chip executes the command with the draft as args. */
  const submit = useCallback(() => {
    const chosen = command;
    if (!chosen || compactingRef.current) return;
    if (chosen.name !== "compact") return;
    const args = (
      inputRef.current?.value ?? aui.composer.getState().text
    ).trim();
    const controller = new AbortController();
    compactingRef.current = controller;
    setCompacting(true);
    void compactConversation(aui, args, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (!result.ok) {
          console.error("compact failed", result.message);
          return;
        }
        setCommand(null);
        setToken(null);
        tokenRef.current = null;
        aui.composer.setText("");
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        console.error("compact failed", error);
      })
      .finally(() => {
        if (compactingRef.current !== controller) return;
        compactingRef.current = null;
        setCompacting(false);
      });
  }, [aui, command]);

  const stop = useCallback(() => {
    compactingRef.current?.abort();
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
    if (compactingRef.current) {
      event.preventDefault();
      stop();
      return;
    }
    if (!command) return;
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
  const indicator = compacting ? <CompactingIndicator /> : null;

  return {
    hasCommand: command !== null,
    compacting,
    submit,
    stop,
    chip,
    indicator,
    node,
    inputRef,
    onChange,
    onKeyUp: syncFromInput,
    onSelect: syncFromInput,
    onSubmit,
  };
}
