/** Slash commands through the official pre-built trigger popover. The
 * trigger owns detection, clicks, arrows, Enter/Tab and Escape; this file
 * only declares the commands and the icon mapping. */

import { useAui, unstable_useSlashCommandAdapter } from "@assistant-ui/react";
import { Minimize2Icon, SlashIcon } from "lucide-react";
import { ComposerTriggerPopover } from "@/components/assistant-ui/elements/composer-trigger-popover.aui";
import { compactConversation } from "./compact";

export function ComposerSlashCommands() {
  const aui = useAui();

  const slash = unstable_useSlashCommandAdapter({
    commands: [
      {
        id: "compact",
        icon: "Minimize2",
        execute: () => {
          void compactConversation(aui)
            .then((result) => {
              if (!result.ok) console.error("compact failed", result.message);
            })
            .catch((error) => console.error("compact failed", error));
        },
      },
    ],
    removeOnExecute: true,
    iconMap: { Minimize2: Minimize2Icon },
    fallbackIcon: SlashIcon,
  });

  return <ComposerTriggerPopover char="/" {...slash} />;
}
