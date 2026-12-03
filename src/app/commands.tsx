/** Slash commands with the official composer element UI: type "/" in the
 * draft, filter with useSlashMatches, and render ComposerMenu /
 * ComposerCommandItem directly. The row carries the icon, /name, an inline
 * description and the ↵ hint on the highlighted item. */

import {
  useMemo,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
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
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onChange: (event: ChangeEvent<HTMLTextAreaElement>) => void;
  node: ReactNode;
} {
  const { t } = useTranslation();
  const aui = useAui();
  const text = useAuiState((s) => s.composer.text);
  const [highlighted, setHighlighted] = useState(0);
  const [dismissed, setDismissed] = useState(false);

  const commands = useMemo<ComposerCommand[]>(
    () => [
      {
        name: "compact",
        description: t("commands.compact.description"),
        icon: Minimize2Icon,
      },
    ],
    [t],
  );
  const matches = useSlashMatches(text, commands);
  const open = !dismissed && matches.length > 0;
  const active = matches.length
    ? ((highlighted % matches.length) + matches.length) % matches.length
    : 0;

  const run = (command: ComposerCommand) => {
    aui.composer.setText("");
    setDismissed(true);
    if (command.name !== "compact") return;
    void compactConversation(aui)
      .then((result) => {
        if (!result.ok) console.error("compact failed", result.message);
      })
      .catch((error) => console.error("compact failed", error));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!open) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setHighlighted(active + (event.key === "ArrowDown" ? 1 : -1));
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const command = matches[active];
      if (command) run(command);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      setDismissed(true);
    }
  };

  const onChange = (_event: ChangeEvent<HTMLTextAreaElement>) => {
    setDismissed(false);
  };

  const node = (
    <ComposerMenu open={open} className="w-96">
      {matches.map((command, index) => (
        <ComposerCommandItem
          key={command.name}
          command={command}
          active={index === active}
          onMouseMove={() => setHighlighted(index)}
          onClick={() => run(command)}
        />
      ))}
    </ComposerMenu>
  );

  return { onKeyDown, onChange, node };
}
