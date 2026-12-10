/** The slash menu: caret token tracking, the capture-phase keyboard routing
 * and attaching the chosen command as a composer chip. */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import type { useAui } from "@assistant-ui/react";
import {
  ComposerCommandItem,
  ComposerMenu,
  useSlashMatches,
  type ComposerCommand,
} from "@/components/assistant-ui/elements/composer";
import { COMMANDS } from "./command-list";

type SlashToken = { start: number; end: number; query: string };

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

export function useSlashMenu(
  aui: ReturnType<typeof useAui>,
  inputRef: RefObject<HTMLTextAreaElement | null>,
) {
  const [command, setCommand] = useState<ComposerCommand | null>(null);
  const [token, setToken] = useState<SlashToken | null>(null);
  const [highlighted, setHighlighted] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const tokenRef = useRef<SlashToken | null>(null);

  const matches = useSlashMatches(token ? `/${token.query}` : "", COMMANDS);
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
    [aui, inputRef],
  );

  /** Drop the chip and the menu state, e.g. after a send or a session switch. */
  const clear = useCallback(() => {
    setCommand(null);
    setToken(null);
    tokenRef.current = null;
    setDismissed(false);
    setHighlighted(0);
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

  const node: ReactNode = (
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

  return {
    command,
    node,
    syncToken,
    syncFromInput,
    clear,
    removeCommand,
    setDismissed,
  };
}
