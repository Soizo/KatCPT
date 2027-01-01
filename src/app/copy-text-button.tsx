/** Settings copy-value primitive: click the text itself to copy `text` to the
 *  clipboard. Icon-free stock ghost Button + Tooltip (non-selectable per the
 *  text whitelist) that underlines on hover and shows "Copied" on success. */

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export function CopyTextButton({
  text,
  label,
  className,
  dataSlot = "aui_copy-text-button",
}: {
  /** String written to the clipboard. */
  text: string;
  /** Displayed text; defaults to `text`. */
  label?: string;
  className?: string;
  dataSlot?: string;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1600);
    } catch (cause) {
      console.error("[copy-text-button] copy failed", cause);
    }
  };

  const tooltipText = copied ? t("action.copied") : t("action.copy");

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => void copy()}
              aria-label={`${tooltipText}: ${text}`}
              className={cn(
                "text-muted-foreground hover:text-foreground h-auto rounded-md px-1.5 py-0.5 font-normal underline-offset-4 hover:underline",
                className,
              )}
              data-slot={dataSlot}
            />
          }
        >
          <span className="truncate">{label ?? text}</span>
        </TooltipTrigger>
        <TooltipContent>{tooltipText}</TooltipContent>
      </Tooltip>
      <span role="status" className="sr-only">
        {copied ? t("action.copied") : ""}
      </span>
    </TooltipProvider>
  );
}
