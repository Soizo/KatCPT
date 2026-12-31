/** Shared card body for CLI connector tools (`github`, `mail`, `gmail`). */

import { useTranslation } from "react-i18next";
import type { ReactNode } from "react";
import {
  mono,
  ShimmerLabel,
} from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import { ToolCard } from "./tool-card";

export function CliToolCard({
  slot,
  icon,
  titleKey,
  detail,
  running,
  failed,
  result,
  labels,
}: {
  slot: string;
  icon: ReactNode;
  titleKey: string;
  detail?: string;
  running: boolean;
  failed: boolean;
  result?: { output?: string; error?: string };
  labels: { running: string; failed: string; done: string };
}) {
  const { t } = useTranslation();
  const output = result?.output ?? "";

  return (
    <ToolCard
      slot={slot}
      icon={icon}
      title={t(titleKey)}
      detail={detail || undefined}
      status={
        running ? (
          <ShimmerLabel className="relative inline-block leading-none">
            {t(labels.running)}
          </ShimmerLabel>
        ) : failed ? (
          <span className="text-destructive fade-in animate-in duration-300">
            {t(labels.failed)}
          </span>
        ) : (
          <span className="fade-in animate-in duration-300">
            {t(labels.done)}
          </span>
        )
      }
      hasDetails={output.length > 0 || failed}
    >
      {result?.error ? (
        <pre
          className={cn(
            mono,
            "text-destructive max-h-72 overflow-auto leading-relaxed whitespace-pre-wrap",
          )}
        >
          {result.error}
        </pre>
      ) : (
        <pre
          className={cn(
            mono,
            "max-h-80 overflow-auto leading-relaxed whitespace-pre-wrap",
          )}
        >
          {output}
        </pre>
      )}
    </ToolCard>
  );
}
