/** The command record in a sent turn and in the edit composer share one shell:
 * a field chip with the glyph, `/name`, then optional edit actions. */

import { type FC, type ReactNode } from "react";
import { ChevronDownIcon, XIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TooltipIconButton } from "@/components/assistant-ui/elements/tooltip-icon-button";
import { field } from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import { CommandGlyph } from "./commands";

const commandChipClass = cn(
  field,
  "flex w-fit max-w-full items-center gap-2.5 rounded-2xl py-1.5 ps-1.5 pe-2.5",
);

export const CommandChip: FC<{
  name: string;
  className?: string;
  slot?: string;
  /** Menu contents shown when the name is clicked; omit for a fixed chip. */
  menu?: ReactNode;
  onRemove?: (() => void) | undefined;
  removeDisabled?: boolean | undefined;
  removeLabel?: string | undefined;
  replaceLabel?: string | undefined;
}> = ({
  name,
  className,
  slot = "aui_command-message",
  menu,
  onRemove,
  removeDisabled,
  removeLabel,
  replaceLabel,
}) => {
  const body = (
    <>
      <span
        className={cn(
          field,
          "text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-xl",
        )}
      >
        <CommandGlyph name={name} className="size-4" />
      </span>
      <span className="text-base leading-6">/{name}</span>
    </>
  );

  const remove = onRemove ? (
    <TooltipIconButton
      tooltip={removeLabel ?? ""}
      side="top"
      className="text-muted-foreground hover:text-foreground ms-0.5 size-5 shrink-0"
      disabled={removeDisabled}
      onClick={onRemove}
      aria-label={removeLabel ? `${removeLabel}: /${name}` : undefined}
    >
      <XIcon className="size-3" />
    </TooltipIconButton>
  ) : null;

  if (!onRemove) {
    return (
      <div data-slot={slot} className={cn(commandChipClass, className)}>
        {body}
      </div>
    );
  }

  return (
    <div data-slot={slot} className={cn(commandChipClass, className)}>
      {menu ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                aria-label={
                  replaceLabel ? `${replaceLabel}: /${name}` : undefined
                }
                className="focus-visible:ring-ring/50 flex min-w-0 items-center gap-2.5 rounded-2xl text-start outline-none focus-visible:ring-1"
              />
            }
          >
            {body}
            <ChevronDownIcon className="text-muted-foreground size-3.5 shrink-0" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">{menu}</DropdownMenuContent>
        </DropdownMenu>
      ) : (
        body
      )}
      {remove}
    </div>
  );
};
