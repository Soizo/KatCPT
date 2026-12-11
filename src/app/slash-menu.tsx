/** The slash command menu on the native trigger system: TriggerPopover owns
 *  detection, keyboard navigation and selection; the Directive behavior
 *  inserts the inline command chip; the menu shell reuses the registry
 *  ComposerMenu look. The chip renders through LexicalComposerInput's
 *  directiveChip slot. */

import type { FC } from "react";
import { useTranslation } from "react-i18next";
import {
  ComposerPrimitive,
  unstable_useTriggerPopoverScopeContext,
} from "@assistant-ui/react";
import type { DirectiveChipProps } from "@assistant-ui/react-lexical";
import { ComposerMenu } from "@/components/assistant-ui/elements/composer";
import { field } from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import { CommandGlyph } from "./command-list";
import {
  commandFormatter,
  slashAdapter,
  slashMatcher,
} from "./command-directive";

const itemClass = cn(
  "group flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-[13.5px] transition-colors",
  "hover:bg-foreground/[0.04] data-[highlighted]:bg-foreground/[0.04] dark:data-[highlighted]:bg-foreground/[0.06]",
);

const SlashMenu: FC = () => {
  const { open, items } = unstable_useTriggerPopoverScopeContext();
  return (
    <ComposerMenu open={open} style={{ width: "max-content" }}>
      {items.map((item, index) => (
        <ComposerPrimitive.TriggerPopoverItem
          key={item.id}
          item={item}
          index={index}
          className={itemClass}
        >
          <CommandGlyph
            name={item.id}
            className="text-muted-foreground size-3.5 shrink-0"
          />
          <span className="font-medium">{item.label}</span>
          <span className="text-muted-foreground flex-1 truncate text-start text-xs">
            {item.description}
          </span>
          <kbd className="bg-foreground/[0.06] text-muted-foreground hidden rounded px-1 font-mono text-[10px] group-data-[highlighted]:inline-block">
            ⇥
          </kbd>
        </ComposerPrimitive.TriggerPopoverItem>
      ))}
    </ComposerMenu>
  );
};

export const SlashTrigger: FC = () => {
  const { t } = useTranslation();
  return (
    <ComposerPrimitive.TriggerPopover
      char="/"
      adapter={slashAdapter}
      matcher={slashMatcher}
      aria-label={t("commands.menu")}
      className="contents"
    >
      <ComposerPrimitive.TriggerPopover.Directive
        formatter={commandFormatter}
      />
      <SlashMenu />
    </ComposerPrimitive.TriggerPopover>
  );
};

/** The inline command chip inside the Lexical editor: the sent-turn chip's
 *  glyph and `/name`, sized to the input line. */
export const CommandDirectiveChip: FC<DirectiveChipProps> = ({
  directiveId,
  directiveType,
  label,
}) => {
  if (directiveType !== "command")
    return <span className="aui-directive-chip">{label}</span>;
  return (
    <span
      data-slot="aui_command-directive"
      className={cn(
        field,
        "text-foreground inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-sm leading-5",
      )}
    >
      <CommandGlyph
        name={directiveId}
        className="text-muted-foreground size-3.5 shrink-0"
      />
      {label}
    </span>
  );
};
