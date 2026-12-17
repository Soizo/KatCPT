/** The shared tool-call shell: a surface pill, a status line and the fold that
 * carries the result. Tool renderers supply the icon, labels and content. */

import { useEffect, useState, type ReactNode } from "react";
import { ChevronDownIcon } from "lucide-react";
import {
  CollapsibleContent,
  CollapsibleRoot,
  CollapsibleTrigger,
} from "@/components/assistant-ui/elements/collapsible-root";
import { field, mono } from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";

export function ToolCard({
  slot,
  icon,
  title,
  detail,
  trailing,
  status,
  hasDetails = true,
  defaultOpen = false,
  className,
  children,
}: {
  slot: string;
  icon?: ReactNode;
  title?: ReactNode;
  detail?: ReactNode;
  trailing?: ReactNode;
  status: ReactNode;
  hasDetails?: boolean;
  defaultOpen?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  // Tool results arrive after the card mounts; follow the prop in controlled
  // state instead of changing an uncontrolled Collapsible's default.
  useEffect(() => {
    setOpen(defaultOpen);
  }, [defaultOpen]);
  return (
    <CollapsibleRoot
      data-slot={slot}
      open={open}
      onOpenChange={setOpen}
      className={cn("my-2 flex w-full max-w-none flex-col gap-2.5", className)}
    >
      <CollapsibleTrigger className="group/trigger flex w-full items-start gap-2.5 text-start">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
          <div className="flex max-w-full items-center gap-2">
            <span
              className={cn(
                field,
                "text-foreground/80 inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full px-3 py-1.5 text-xs",
              )}
            >
              {icon}
              {title ? <span className="shrink-0">{title}</span> : null}
              {detail ? (
                <span
                  className={cn(mono, "text-muted-foreground min-w-0 truncate")}
                >
                  {detail}
                </span>
              ) : null}
            </span>
            {trailing}
          </div>
          <div className="text-muted-foreground text-xs">{status}</div>
        </div>
        {hasDetails && (
          <ChevronDownIcon
            className={cn(
              "text-muted-foreground mt-2 size-3.5 shrink-0",
              "transition-transform duration-200 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none",
              "-rotate-90",
              "group-data-open/trigger:rotate-0",
              "group-data-panel-open/trigger:rotate-0",
            )}
          />
        )}
      </CollapsibleTrigger>
      <CollapsibleContent
        className={cn(
          "-mx-2.5 px-2.5",
          "relative overflow-hidden text-sm outline-none",
          "ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:animate-none",
          "data-closed:animate-collapsible-up",
          "data-open:animate-collapsible-down",
          "data-closed:fill-mode-forwards",
          "data-closed:pointer-events-none",
          "[--tw-duration:200ms]",
        )}
      >
        {children}
      </CollapsibleContent>
    </CollapsibleRoot>
  );
}
