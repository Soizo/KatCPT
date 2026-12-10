/** The command's row in the conversation: running with a stop control, or a
 * receipt after a failure, stop or an empty compact. */

import { useEffect, useState, type FC } from "react";
import { useTranslation } from "react-i18next";
import { InfoIcon, SquareIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { ThinkingIndicator } from "@/components/assistant-ui/elements/thinking-indicator";
import { TooltipIconButton } from "@/components/assistant-ui/elements/tooltip-icon-button";
import { cn } from "@/lib/utils";

/** A command has left the composer: it is running in the conversation, or it
 * left a receipt there. */
export type CommandRun = {
  name: string;
  phase: "running" | "error" | "notice";
  message?: string;
};

function useElapsedLabel(active = true): string | undefined {
  const [label, setLabel] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!active) return;
    const start = Date.now();
    setLabel("0s");
    const id = setInterval(() => {
      setLabel(`${Math.round((Date.now() - start) / 1000)}s`);
    }, 1000);
    return () => clearInterval(id);
  }, [active]);
  return active ? label : undefined;
}

const CompactingIndicator: FC = () => {
  const { t } = useTranslation();
  const elapsed = useElapsedLabel();
  return (
    <ThinkingIndicator
      label={t("commands.compact.busy")}
      elapsed={elapsed}
      className="gap-2 text-xs"
    />
  );
};

export const CommandRunRow: FC<{
  run: CommandRun;
  onStop: () => void;
  onDismiss: () => void;
}> = ({ run, onStop, onDismiss }) => {
  const { t } = useTranslation();
  if (run.phase === "running")
    return (
      <div
        data-slot="aui_command-run"
        role="status"
        className="flex items-center gap-2 px-2 py-1"
      >
        <CompactingIndicator />
        <TooltipIconButton
          tooltip={t("action.stop")}
          side="bottom"
          type="button"
          className="text-muted-foreground hover:text-foreground size-6"
          aria-label={t("action.stop")}
          onClick={onStop}
        >
          <SquareIcon className="size-3 fill-current" />
        </TooltipIconButton>
      </div>
    );

  const error = run.phase === "error";
  return (
    <div
      data-slot="aui_command-receipt"
      role={error ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2 px-2 py-1 text-xs",
        error ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {error ? (
        <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
      ) : (
        <InfoIcon className="mt-0.5 size-3.5 shrink-0" />
      )}
      <span className="min-w-0 flex-1">{run.message}</span>
      <TooltipIconButton
        tooltip={t("action.close")}
        side="bottom"
        type="button"
        className="size-5 shrink-0"
        aria-label={t("action.close")}
        onClick={onDismiss}
      >
        <XIcon className="size-3" />
      </TooltipIconButton>
    </div>
  );
};
