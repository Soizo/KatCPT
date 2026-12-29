/* oxlint-disable react/only-export-components -- The renderer ships beside its toolkit entry. */
/** The GitHub card for a `github` tool call: the structured operation in the
 * pill, the text response folded underneath. The call runs through the Rust
 * CLI runner described in github.ts. */

import { useTranslation } from "react-i18next";
import {
  type ToolCallMessagePartProps,
  type Toolkit,
} from "@assistant-ui/react";
import { GitHubIcon } from "@/components/icons/github";
import {
  mono,
  ShimmerLabel,
} from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import type { GithubArgs, GithubToolResult } from "./github";
import { ToolCard } from "./tool-card";

function GithubToolUI({
  args,
  result,
  status,
}: ToolCallMessagePartProps<GithubArgs, GithubToolResult>) {
  const { t } = useTranslation();
  if (status.type === "incomplete") return null;

  const running = status.type === "running";
  const failed = !running && Boolean(result?.error);
  const legacy = (args as { args?: unknown }).args;
  const command = Array.isArray(legacy)
    ? legacy.map(String).join(" ")
    : [
        args.action,
        args.repo,
        args.number != null ? `#${args.number}` : undefined,
        args.query,
      ]
        .filter(Boolean)
        .join(" ");
  const output = result?.output ?? "";

  return (
    <ToolCard
      slot="github-tool"
      icon={<GitHubIcon className="text-muted-foreground size-3 shrink-0" />}
      title={t("github.title")}
      detail={command || undefined}
      status={
        running ? (
          <ShimmerLabel className="relative inline-block leading-none">
            {t("github.running")}
          </ShimmerLabel>
        ) : failed ? (
          <span className="text-destructive fade-in animate-in duration-300">
            {t("github.failed")}
          </span>
        ) : (
          <span className="fade-in animate-in duration-300">
            {t("github.done")}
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

export const githubToolkit: Toolkit = {
  github: {
    type: "backend",
    display: "standalone",
    render: GithubToolUI,
  },
};
