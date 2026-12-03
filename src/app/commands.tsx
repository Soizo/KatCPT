/** Slash commands, following the official composer-slash-commands element:
 * TriggerPopoverRoot wraps the whole bar, the trigger and the composer root
 * sit side by side, and the action adapter runs a command when picked. */

import { useTranslation } from "react-i18next";
import {
  ComposerPrimitive,
  useAui,
  unstable_useSlashCommandAdapter,
} from "@assistant-ui/react";
import { floating } from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import { compactConversation } from "./compact";

export function ComposerSlashCommands() {
  const { t } = useTranslation();
  const aui = useAui();

  const slash = unstable_useSlashCommandAdapter({
    commands: [
      {
        id: "compact",
        description: t("commands.compact.description"),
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
  });

  return (
    <ComposerPrimitive.TriggerPopover char="/" adapter={slash.adapter}>
      <ComposerPrimitive.TriggerPopover.Action {...slash.action} />
      <ComposerPrimitive.TriggerPopoverItems>
        {(items) => (
          <div
            className={cn(
              floating,
              "absolute bottom-full z-10 mb-2 w-72 rounded-2xl p-1.5",
            )}
          >
            {items.map((item, index) => (
              <ComposerPrimitive.TriggerPopoverItem
                key={item.id}
                item={item}
                index={index}
                className="data-[highlighted]:bg-foreground/[0.04] flex w-full flex-col items-start gap-0.5 rounded-[10px] px-2.5 py-2 text-start outline-none"
              >
                <span className="text-[13.5px] font-medium">/{item.id}</span>
                {item.description && (
                  <span className="text-muted-foreground text-xs">
                    {item.description}
                  </span>
                )}
              </ComposerPrimitive.TriggerPopoverItem>
            ))}
          </div>
        )}
      </ComposerPrimitive.TriggerPopoverItems>
    </ComposerPrimitive.TriggerPopover>
  );
}
