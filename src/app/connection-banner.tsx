/** The connection banner above the composer: a run pauses while offline and
 * resumes on its own, so the person sees why nothing is moving. Online and
 * idle renders nothing. */

import type { FC } from "react";
import { useTranslation } from "react-i18next";
import { Loader2Icon } from "lucide-react";
import { field } from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import { useConnectionStatus } from "./connection";

export const ConnectionBanner: FC = () => {
  const { t } = useTranslation();
  const { online, activity } = useConnectionStatus();
  const waiting = !online || activity === "waiting";
  if (!waiting && activity !== "retrying") return null;
  return (
    <div
      data-slot="aui_app-connection-banner"
      role="status"
      className={cn(
        field,
        "text-muted-foreground flex items-center gap-2 rounded-xl px-3 py-2 text-sm",
      )}
    >
      <Loader2Icon className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none" />
      <span>
        {waiting ? t("connection.offline") : t("connection.retrying")}
      </span>
    </div>
  );
};
