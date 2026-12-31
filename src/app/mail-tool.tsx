/* oxlint-disable react/only-export-components -- The renderer ships beside its toolkit entry. */
/** The Mail card for a `mail` tool call; runs through the Rust himalaya runner. */

import { Mail } from "lucide-react";
import type { ToolCallMessagePartProps, Toolkit } from "@assistant-ui/react";
import type { MailAccountResult, MailArgs, MailToolResult } from "./mail";
import { CliToolCard } from "./cli-tool-card";

const entryOutput = (entry: MailAccountResult): string =>
  entry.output ??
  (entry.data !== undefined ? JSON.stringify(entry.data, null, 2) : "");

function MailToolUI({
  args,
  result,
  status,
}: ToolCallMessagePartProps<MailArgs, MailToolResult>) {
  if (status.type === "incomplete") return null;
  const running = status.type === "running";
  const actionDetail = [args?.action, args?.mailbox, args?.id, args?.query]
    .filter(Boolean)
    .join(" · ");
  const icon = <Mail className="text-muted-foreground size-3 shrink-0" />;
  const labels = {
    running: "mail.running",
    failed: "mail.failed",
    done: "mail.done",
  };

  if (result?.accounts) {
    return (
      <div className="flex flex-col gap-2" data-slot="aui_mail-tool-accounts">
        {result.accounts.map((entry) => (
          <CliToolCard
            key={entry.account.id}
            slot="mail-tool"
            icon={icon}
            titleKey="mail.title"
            detail={[entry.account.label, actionDetail]
              .filter(Boolean)
              .join(" · ")}
            running={running}
            failed={!running && Boolean(entry.error)}
            result={{ output: entryOutput(entry), error: entry.error }}
            labels={labels}
          />
        ))}
      </div>
    );
  }

  const detail = [result?.account?.label, actionDetail]
    .filter(Boolean)
    .join(" · ");

  return (
    <CliToolCard
      slot="mail-tool"
      icon={icon}
      titleKey="mail.title"
      detail={detail}
      running={running}
      failed={!running && Boolean(result?.error)}
      result={result}
      labels={labels}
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
