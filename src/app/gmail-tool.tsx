/* oxlint-disable react/only-export-components -- The renderer ships beside its toolkit entry. */
/** The Gmail card for a `gmail` tool call; runs through the Rust gwscli runner. */

import type { ToolCallMessagePartProps, Toolkit } from "@assistant-ui/react";
import { GmailIcon } from "./gmail-icon";
import type { GmailArgs, GmailToolResult } from "./gmail";
import { CliToolCard } from "./cli-tool-card";

function GmailToolUI({
  args,
  result,
  status,
}: ToolCallMessagePartProps<GmailArgs, GmailToolResult>) {
  if (status.type === "incomplete") return null;
  const running = status.type === "running";
  const failed = !running && Boolean(result?.error);
  const detail = [args.action, args.threadId ?? args.messageId, args.query]
    .filter(Boolean)
    .join(" ");

  return (
    <CliToolCard
      slot="gmail-tool"
      icon={<GmailIcon className="text-muted-foreground size-3 shrink-0" />}
      titleKey="gmail.title"
      detail={detail}
      running={running}
      failed={failed}
      result={result}
      labels={{
        running: "gmail.running",
        failed: "gmail.failed",
        done: "gmail.done",
      }}
    />
  );
}

export const gmailToolkit: Toolkit = {
  gmail: {
    type: "backend",
    display: "standalone",
    render: GmailToolUI,
  },
};
