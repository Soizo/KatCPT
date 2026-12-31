/* oxlint-disable react/only-export-components -- The renderer ships beside its toolkit entry. */
/** The GitHub card for a `github` tool call: the structured operation in the
 * pill, the text response folded underneath. Historical transcript cards with
 * legacy `args` arrays still render their stored command text. */

import type { ToolCallMessagePartProps, Toolkit } from "@assistant-ui/react";
import { GitHubIcon } from "@/components/icons/github";
import type { GithubArgs, GithubToolResult } from "./github";
import { CliToolCard } from "./cli-tool-card";

function GithubToolUI({
  args,
  result,
  status,
}: ToolCallMessagePartProps<GithubArgs, GithubToolResult>) {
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

  return (
    <CliToolCard
      slot="github-tool"
      icon={<GitHubIcon className="text-muted-foreground size-3 shrink-0" />}
      titleKey="github.title"
      detail={command}
      running={running}
      failed={failed}
      result={result}
      labels={{
        running: "github.running",
        failed: "github.failed",
        done: "github.done",
      }}
    />
  );
}

export const githubToolkit: Toolkit = {
  github: {
    type: "backend",
    display: "standalone",
    render: GithubToolUI,
  },
};
