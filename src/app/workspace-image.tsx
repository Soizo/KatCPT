/** Markdown images that point into the open session's workspace.
 *
 * A model that saves `quadratic.png` can write
 * `![description](/workspace/quadratic.png)` in its reply; the renderer reads
 * the file through the same Tauri command the Python card uses and swaps in a
 * blob URL. Other image sources stay ordinary URLs, and a missing file falls
 * back to its alt text instead of a broken-image icon. */

import { useTranslation } from "react-i18next";
import { useAuiState } from "@assistant-ui/react";
import { cn } from "@/lib/utils";
import { readAgents } from "./user-data";
import { useWorkspaceBlob } from "./workspace-blob";
import { mimeFor, workspacePathFromSrc } from "./workspace";

export function WorkspaceImage({
  src,
  alt,
  className,
  ...props
}: React.ComponentProps<"img">) {
  const { t } = useTranslation();
  const session = useAuiState(
    (state) => state.threadListItem?.remoteId ?? state.threadListItem?.id,
  );
  const path = workspacePathFromSrc(src);
  const agent = readAgents().activeAgentId;
  const url = useWorkspaceBlob(
    agent,
    session ?? "",
    path ?? "",
    path ? mimeFor(path) : "",
  );

  if (!path) {
    return <img src={src} alt={alt} className={className} {...props} />;
  }
  if (url) {
    return (
      <img
        src={url}
        alt={alt}
        loading="lazy"
        className={className}
        {...props}
      />
    );
  }
  return (
    <span
      data-slot="workspace-image-placeholder"
      className={cn(
        "text-muted-foreground bg-muted/30 flex min-h-32 w-full items-center justify-center rounded-xl border border-border/60 px-4 py-6 text-sm",
        className,
      )}
    >
      {alt || t("workspaceImage.placeholder")}
    </span>
  );
}
