/** Markdown images rendered at natural pixel size through PixelImage.
 *
 * A model that saves `quadratic.png` can write
 * `![description](/workspace/quadratic.png)` in its reply; the renderer reads
 * the file through the same Tauri command the Python card uses and swaps in a
 * blob URL. Other image sources stay ordinary URLs. Both share PixelImage's
 * preview and zoom, with no filename or source description underneath. */

import { useTranslation } from "react-i18next";
import { useAuiState } from "@assistant-ui/react";
import { floating } from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import { PixelImage } from "./message-image";
import { readAgents } from "./user-data";
import { useWorkspaceBlob } from "./workspace-blob";
import { mimeFor, workspacePathFromSrc } from "./workspace";

const frame = "my-3";

export function WorkspaceImage({
  src,
  alt,
  title,
  className,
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

  if (!path && !src) return null;

  if (!path) {
    return (
      <PixelImage
        src={src ?? ""}
        alt={alt}
        title={title}
        className={cn(frame, className)}
      />
    );
  }

  if (url) {
    return <PixelImage src={url} alt={alt} className={cn(frame, className)} />;
  }

  return (
    <span
      data-slot="aui_workspace-image-placeholder"
      className={cn(
        floating,
        "text-muted-foreground flex min-h-32 w-full items-center justify-center rounded-xl px-4 py-6 text-sm",
        frame,
        className,
      )}
    >
      {alt || t("workspaceImage.placeholder")}
    </span>
  );
}
