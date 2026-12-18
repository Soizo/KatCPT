/* oxlint-disable react/only-export-components -- The renderer ships beside its tool entry. */
import type { ToolCallMessagePartProps, Toolkit } from "@assistant-ui/react";
import { HistoryIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import {
  CollapsibleContent,
  CollapsibleRoot,
  CollapsibleTrigger,
} from "@/components/assistant-ui/elements/collapsible-root";
import { mono, paper } from "@/components/assistant-ui/elements/surfaces";
import type { RecallArgs, RecallResult } from "./recall";

function RecallToolUI({
  args,
  result,
  isError,
  status,
}: ToolCallMessagePartProps<RecallArgs, RecallResult>) {
  const { t } = useTranslation();
  if (status.type === "incomplete") return null;

  const reading = args.action === "read";
  const matches =
    result && "matches" in result
      ? result.matches
      : result && "entries" in result
        ? result.entries
        : [];
  const content = result && "content" in result ? result.content : "";
  const error = isError
    ? t("recall.failed")
    : result && "error" in result
      ? result.error
      : undefined;
  const waiting = status.type === "running" && result === undefined;

  return (
    <CollapsibleRoot
      data-slot="aui_recall-tool"
      className={cn("my-2 rounded-xl px-3 py-2", paper)}
    >
      <CollapsibleTrigger className="flex w-full items-center gap-2 text-left">
        <HistoryIcon className="text-muted-foreground size-3.5 shrink-0" />
        <span className="text-foreground text-xs font-medium">
          {reading
            ? t("recall.read")
            : args.action === "timeline"
              ? t("recall.timeline")
              : t("recall.search")}
        </span>
        <span className={cn(mono, "text-muted-foreground min-w-0 truncate")}>
          {reading ? (args.id ?? "") : (args.query ?? "")}
        </span>
        {!reading && !error && !waiting && (
          <span className={cn(mono, "text-muted-foreground ms-auto shrink-0")}>
            {t("recall.matches", { count: matches.length })}
          </span>
        )}
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-2">
        {waiting ? (
          <p className="text-muted-foreground text-xs">
            {t("recall.searching")}
          </p>
        ) : error ? (
          <p className="text-destructive text-xs">{error}</p>
        ) : reading ? (
          content ? (
            <pre className="text-foreground max-h-80 overflow-auto font-mono text-xs whitespace-pre-wrap break-words">
              {content}
            </pre>
          ) : (
            <p className="text-muted-foreground text-xs">{t("recall.empty")}</p>
          )
        ) : matches.length > 0 ? (
          <div className="flex flex-col gap-2">
            {matches.map((match) => (
              <div key={match.id} className="text-xs">
                <div className={cn(mono, "text-muted-foreground")}>
                  {match.role} · {match.createdAt.slice(0, 10)} · {match.id}
                </div>
                <p className="text-foreground mt-0.5">{match.snippet}</p>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-muted-foreground text-xs">{t("recall.empty")}</p>
        )}
      </CollapsibleContent>
    </CollapsibleRoot>
  );
}

export const recallToolkit: Toolkit = {
  recall: {
    type: "backend",
    display: "standalone",
    render: RecallToolUI,
  },
};
