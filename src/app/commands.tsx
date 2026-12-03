/** Slash commands, wired the way the assistant-ui guide lays them out: a
 * TriggerPopoverRoot around the composer, an action adapter for "/", and the
 * primitive list UI. Adding a command is one entry in `commands`. */

import { useTranslation } from "react-i18next";
import {
  ComposerPrimitive,
  useAui,
  unstable_useSlashCommandAdapter,
} from "@assistant-ui/react";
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
    <ComposerPrimitive.TriggerPopover
      char="/"
      adapter={slash.adapter}
      className="bg-popover text-popover-foreground absolute start-0 bottom-full z-50 mb-2 w-64 overflow-hidden rounded-xl border"
    >
      <ComposerPrimitive.TriggerPopover.Action {...slash.action} />
      <ComposerPrimitive.TriggerPopoverItems>
        {(items) => (
          <div className="flex flex-col py-1">
            {items.map((item, index) => (
              <ComposerPrimitive.TriggerPopoverItem
                key={item.id}
                item={item}
                index={index}
                className="hover:bg-accent focus:bg-accent data-[highlighted]:bg-accent flex w-full flex-col items-start gap-0.5 px-3 py-2 text-start transition-colors outline-none"
              >
                <span className="text-sm font-medium">{item.label}</span>
                {item.description && (
                  <span className="text-muted-foreground text-xs leading-tight">
                    {item.description}
                  </span>
                )}
              </ComposerPrimitive.TriggerPopoverItem>
            ))}
            {items.length === 0 && (
              <div className="text-muted-foreground px-3 py-2 text-sm">
                {t("commands.empty")}
              </div>
            )}
          </div>
        )}
      </ComposerPrimitive.TriggerPopoverItems>
    </ComposerPrimitive.TriggerPopover>
  );
}
