/** Slash commands with the official composer element rows: icon, /name and
 * the ↵ hint on the highlighted row. The draft is the query; the composer
 * menu is purely visual, while this hook owns the highlight and the
 * arrow/Tab/Enter/Escape keys. */

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
  type ReactNode,
} from "react";
import { useAui, useAuiState } from "@assistant-ui/react";
import { Minimize2Icon } from "lucide-react";
import {
  ComposerCommandItem,
  ComposerMenu,
  useSlashMatches,
  type ComposerCommand,
} from "@/components/assistant-ui/elements/composer";
import { compactConversation } from "./compact";

export function useSlashCommands(): {
  onChange: (event: ChangeEvent<HTMLTextAreaElement>) => void;
  node: ReactNode;
} {
  const aui = useAui();
  const text = useAuiState((s) => s.composer.text);
  const [highlighted, setHighlighted] = useState(0);
  const [dismissed, setDismissed] = useState(false);

  const commands = useMemo<ComposerCommand[]>(
    () => [
      {
        name: "compact",
        description: "",
        icon: Minimize2Icon,
      },
    ],
    [],
  );
  const matches = useSlashMatches(text, commands);
  const open = !dismissed && matches.length > 0;
  const active = matches.length
    ? ((highlighted % matches.length) + matches.length) % matches.length
    : 0;

  const complete = useCallback(
    (command: ComposerCommand) => {
      setDismissed(false);
      setHighlighted(0);
      aui.composer.setText(`/${command.name}`);
    },
    [aui],
  );

  const run = useCallback(
    (command: ComposerCommand) => {
      aui.composer.setText("");
      setDismissed(true);
      if (command.name !== "compact") return;
      void compactConversation(aui)
        .then((result) => {
          if (!result.ok) console.error("compact failed", result.message);
        })
        .catch((error) => console.error("compact failed", error));
    },
    [aui],
  );

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || !target.closest(".aui-composer-root"))
        return;
      const command = matches[active];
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
      if (!command) return;
      if (event.key === "Tab") {
        consume();
        complete(command);
        return;
      }
      if (event.key === "Enter") {
        consume();
        run(command);
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [aui, active, complete, matches, open, run]);

  const onChange = (_event: ChangeEvent<HTMLTextAreaElement>) => {
    setDismissed(false);
  };

  const node = (
    <ComposerMenu open={open} style={{ width: "max-content" }}>
      {matches.map((command, index) => (
        <ComposerCommandItem
          key={command.name}
          command={command}
          active={index === active}
          onMouseMove={() => setHighlighted(index)}
          onClick={(event) => {
            complete(command);
            event.currentTarget
              .closest(".aui-composer-root")
              ?.querySelector<HTMLTextAreaElement>(
                '[data-slot="aui_composer-input"]',
              )
              ?.focus();
          }}
        />
      ))}
    </ComposerMenu>
  );

  return { onChange, node };
}
