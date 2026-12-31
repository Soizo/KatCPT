/* oxlint-disable react/only-export-components -- The renderer ships beside its toolkit entry. */
/** The Mail card for a `mail` tool call; runs through the Rust himalaya runner. */

import { Mail } from "lucide-react";
import type { ToolCallMessagePartProps, Toolkit } from "@assistant-ui/react";
import type { MailArgs, MailToolResult } from "./mail";
import { CliToolCard } from "./cli-tool-card";

function MailToolUI({
  args,
  result,
  status,
}: ToolCallMessagePartProps<MailArgs, MailToolResult>) {
  if (status.type === "incomplete") return null;
  const running = status.type === "running";
  const failed = !running && Boolean(result?.error);
  const detail = [
    result?.account?.label,
    args.action,
    args.mailbox,
    args.id,
    args.query,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <CliToolCard
      slot="mail-tool"
      icon={<Mail className="text-muted-foreground size-3 shrink-0" />}
      titleKey="mail.title"
      detail={detail}
      running={running}
      failed={failed}
      result={result}
      labels={{
        running: "mail.running",
        failed: "mail.failed",
        done: "mail.done",
      }}
    />
  );
}

export const mailToolkit: Toolkit = {
  mail: {
    type: "backend",
    display: "standalone",
    render: MailToolUI,
  },
};
