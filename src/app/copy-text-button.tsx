/** Settings copy-value primitive: click the text itself to copy `text` to the
 *  clipboard. Icon-free stock ghost Button (non-selectable per the text
 *  whitelist) with no Tooltip bubble: underlines on hover, and briefly shows a
 *  non-layout-shifting Check icon beside the text after a successful copy.
 *  When there is no copyable text (or no clipboard API), renders plain text. */

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function CopyTextButton({
  text,
  label,
  disabled = false,
  className,
  dataSlot = "aui_copy-text-button",
}: {
  /** String written to the clipboard. */
  text: string;
  /** Displayed text; defaults to `text`. */
  label?: string;
  /** Render plain non-interactive text (no button, hover or underline). */
  disabled?: boolean;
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

  const canCopy =
    !disabled &&
    text.trim().length > 0 &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.clipboard?.writeText);

  const copy = async () => {
    if (!canCopy) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1600);
    } catch (cause) {
      setCopied(false);
      console.error("[copy-text-button] copy failed", cause);
    }
  };

  if (!canCopy) {
    return (
      <span
        className={cn(
          "text-muted-foreground pointer-events-none min-w-0 truncate",
          className,
        )}
        data-slot={dataSlot}
      >
        {label ?? text}
      </span>
    );
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        onClick={() => void copy()}
        aria-label={
          copied ? t("action.copied") : `${t("action.copy")}: ${text}`
        }
        className={cn(
          "text-muted-foreground hover:text-foreground relative h-auto rounded-md px-1.5 py-0.5 font-normal underline-offset-4 hover:underline",
          className,
        )}
        data-slot={dataSlot}
      >
        <span className="truncate">{label ?? text}</span>
        {copied && (
          <Check
            className="text-foreground pointer-events-none absolute top-1/2 -right-4 size-3 -translate-y-1/2"
            data-slot={`${dataSlot}-check`}
          />
        )}
      </Button>
      <span role="status" className="sr-only">
        {copied ? t("action.copied") : ""}
      </span>
    </>
  );
}
