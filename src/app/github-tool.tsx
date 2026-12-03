/* oxlint-disable react/only-export-components -- The renderer ships beside its toolkit entry. */
/** The GitHub card for a `github` tool call: the gh command in the pill, the
 * text response folded underneath. The call runs through the Rust CLI runner
 * described in github.ts. */

import { useTranslation } from "react-i18next";
import {
  type ToolCallMessagePartProps,
  type Toolkit,
} from "@assistant-ui/react";
import { ChevronDownIcon } from "lucide-react";
import { GitHubIcon } from "@/components/icons/github";
import {
  CollapsibleContent,
  CollapsibleRoot,
  CollapsibleTrigger,
} from "@/components/assistant-ui/elements/collapsible-root";
import {
  field,
  mono,
  ShimmerLabel,
} from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import type { GithubArgs, GithubToolResult } from "./github";

function GithubToolUI({
  args,
  result,
  status,
}: ToolCallMessagePartProps<GithubArgs, GithubToolResult>) {
  const { t } = useTranslation();
  if (status.type === "incomplete") return null;

  const running = status.type === "running";
  const failed = !running && Boolean(result?.error);
  const command = (args.args ?? []).join(" ");
  const output = result?.output ?? "";

  return (
    <CollapsibleRoot
      data-slot="github-tool"
      className="my-2 flex w-full max-w-none flex-col gap-2.5"
    >
      <CollapsibleTrigger className="group/trigger flex w-full items-start gap-2.5 text-start">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
          <span
            className={cn(
              field,
              "text-foreground/80 inline-flex max-w-full items-center gap-1.5 rounded-full px-3 py-1.5 text-xs",
            )}
          >
            <GitHubIcon className="text-muted-foreground size-3 shrink-0" />
            <span className="shrink-0">{t("github.title")}</span>
            {command && (
              <span className={cn(mono, "text-muted-foreground truncate")}>
                {command}
              </span>
            )}
          </span>
          <div className="text-muted-foreground text-xs">
            {running ? (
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
            )}
          </div>
        </div>
        {(output.length > 0 || failed) && (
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
      </CollapsibleContent>
    </CollapsibleRoot>
  );
}

export const githubToolkit: Toolkit = {
  github: {
    type: "backend",
    display: "standalone",
    render: GithubToolUI,
  },
};
