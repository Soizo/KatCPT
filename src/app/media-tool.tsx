/* oxlint-disable react/only-export-components -- The renderer ships beside its toolkit entry. */
/** Inspect media without leaving the conversation: pull a frame out of a video
 * or render an SVG, save the PNG in the workspace, and show it in the card. */

import { useTranslation } from "react-i18next";
import type { ToolCallMessagePartProps, Toolkit } from "@assistant-ui/react";
import { FilmIcon, ImageIcon } from "lucide-react";
import { jsonSchema, tool } from "ai";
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
import {
  base64Text,
  dataUrlToBlob,
  dataUrlToBytes,
  extractVideoFrame,
  renderSvg,
  svgSourceFromDataUrl,
} from "./media-render";
import { readSessionMessages } from "./user-data";
import {
  decodeBase64,
  mimeFor,
  readWorkspaceFile,
  writeWorkspaceFiles,
  workspacePathFromSrc,
} from "./workspace";
import { useWorkspaceBlob } from "./workspace-blob";
import { WorkspaceFileRow } from "./workspace-file-row";

export type MediaAction = "video_frame" | "svg_png";

export type MediaArgs = {
  action: MediaAction;
  source: string;
  time?: number;
  width?: number;
};

export type MediaToolResult = {
  path?: string;
  width?: number;
  height?: number;
  bytes?: number;
  time?: number;
  source?: string;
  error?: string;
  agent?: string;
  session?: string;
};

const MAX_SIDE = 2048;
const MAX_SOURCE_BYTES = 64 * 1024 * 1024;

const MEDIA_DESCRIPTION = `Inspect media in this conversation. action video_frame extracts one frame at a time (seconds, default 0); svg_png renders an SVG to PNG. source is "attachment:<id>" or a workspace path. The PNG is written under .katcpt/media and the result returns its path, width, height, bytes and time. Reference the result in a reply as ![description](/workspace/<path>). Video support follows the system webview's codecs.`;

const MEDIA_SCHEMA = jsonSchema<MediaArgs>({
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: ["video_frame", "svg_png"],
      description: "Which kind of render to make.",
    },
    source: {
      type: "string",
      description:
        'An attachment reference such as "attachment:<id>", or a workspace path.',
    },
    time: {
      type: "number",
      description: "For video_frame, the timestamp in seconds (default 0).",
    },
    width: {
      type: "integer",
      description:
        "Maximum output side in pixels (default 2048, capped at 4096).",
    },
  },
  required: ["action", "source"],
});

type AttachmentRecord = {
  id?: string;
  name?: string;
  contentType?: string;
  content?: unknown[];
};

type Source = {
  blob: Blob;
  name: string;
  mime: string;
  text?: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const attachmentById = async (
  session: string,
  id: string,
): Promise<AttachmentRecord | undefined> => {
  const repository = await readSessionMessages(session);
  for (const item of repository?.messages ?? []) {
    const attachments = (item.message as { attachments?: unknown }).attachments;
    if (!Array.isArray(attachments)) continue;
    for (const attachment of attachments) {
      if (!isRecord(attachment) || attachment.id !== id) continue;
      return attachment as AttachmentRecord;
    }
  }
  return undefined;
};

const isSvg = (mime: string, name: string): boolean =>
  mime === "image/svg+xml" || name.toLowerCase().endsWith(".svg");

const dataUrlMime = (url: string): string => {
  const comma = url.indexOf(",");
  if (comma < 0) return "application/octet-stream";
  return url.slice(5, comma).split(";")[0] || "application/octet-stream";
};

const sourceFromAttachment = (attachment: AttachmentRecord): Source => {
  const name = attachment.name ?? "media";
  const fallbackMime = attachment.contentType ?? "application/octet-stream";
  for (const part of attachment.content ?? []) {
    if (!isRecord(part)) continue;
    if (part.type === "image" && typeof part.image === "string") {
      const mime = dataUrlMime(part.image) || fallbackMime;
      return {
        blob: dataUrlToBlob(part.image),
        name,
        mime,
        ...(isSvg(mime, name)
          ? { text: svgSourceFromDataUrl(part.image) }
          : {}),
      };
    }
    if (
      part.type === "file" &&
      typeof part.data === "string" &&
      typeof part.mimeType === "string"
    ) {
      const blob = part.data.startsWith("data:")
        ? dataUrlToBlob(part.data)
        : new Blob([decodeBase64(part.data)], { type: part.mimeType });
      return {
        blob,
        name: typeof part.filename === "string" ? part.filename : name,
        mime: part.mimeType,
        ...(isSvg(part.mimeType, name)
          ? {
              text: part.data.startsWith("data:")
                ? svgSourceFromDataUrl(part.data)
                : base64Text(part.data),
            }
          : {}),
      };
    }
    if (part.type === "text" && typeof part.text === "string") {
      return {
        blob: new Blob([part.text], { type: fallbackMime }),
        name,
        mime: fallbackMime,
        ...(isSvg(fallbackMime, name) ? { text: part.text } : {}),
      };
    }
  }
  throw new Error("The attachment has no readable media.");
};

const resolveSource = async (
  agent: string,
  session: string,
  source: string,
): Promise<Source> => {
  if (source.startsWith("attachment:")) {
    const id = source.slice("attachment:".length);
    if (!id) throw new Error("The attachment reference has no id.");
    const attachment = await attachmentById(session, id);
    if (!attachment) throw new Error("The attachment was not found.");
    return sourceFromAttachment(attachment);
  }

  const path =
    workspacePathFromSrc(source) ?? source.replace(/^\/?workspace\//, "");
  if (!path || path.split("/").some((part) => part === ".." || part === "."))
    throw new Error("The workspace path is not valid.");
  const base64 = await readWorkspaceFile(agent, session, path);
  if (!base64) throw new Error("The workspace file was not found.");
  const bytes = decodeBase64(base64);
  if (bytes.byteLength > MAX_SOURCE_BYTES)
    throw new Error("The source file is too large.");
  const mime = mimeFor(path);
  const name = path.split("/").at(-1) ?? "media";
  return {
    blob: new Blob([bytes], { type: mime }),
    name,
    mime,
    ...(isSvg(mime, name) ? { text: base64Text(base64) } : {}),
  };
};

const outputPath = (source: Source, action: MediaAction): string => {
  const base =
    source.name
      .replace(/\.[^.]+$/, "")
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "media";
  return `.katcpt/media/${base}-${action}-${Date.now()}.png`;
};

export const mediaTool = ({
  agent,
  session,
}: {
  agent: string;
  session: string;
}) =>
  tool({
    description: MEDIA_DESCRIPTION,
    inputSchema: MEDIA_SCHEMA,
    execute: async ({ action, source, time, width }) => {
      try {
        const resolved = await resolveSource(agent, session, source);
        const maxSide = Math.min(Math.max(width ?? MAX_SIDE, 64), 4096);
        const rendered =
          action === "video_frame"
            ? await extractVideoFrame(resolved.blob, time ?? 0, { maxSide })
            : await renderSvg(resolved.text ?? (await resolved.blob.text()), {
                maxSide,
              });
        const bytes = dataUrlToBytes(rendered.dataUrl);
        const path = outputPath(resolved, action);
        await writeWorkspaceFiles(agent, session, [{ path, data: bytes }]);
        return {
          path,
          width: rendered.width,
          height: rendered.height,
          bytes: bytes.byteLength,
          ...(action === "video_frame" ? { time: time ?? 0 } : {}),
          source,
          agent,
          session,
        };
      } catch (cause) {
        return {
          error: cause instanceof Error ? cause.message : String(cause),
          agent,
          session,
        };
      }
    },
  });

function MediaToolUI({
  args,
  result,
  status,
}: ToolCallMessagePartProps<MediaArgs, MediaToolResult>) {
  const { t } = useTranslation();
  const url = useWorkspaceBlob(
    result?.agent ?? "",
    result?.session ?? "",
    result?.path ?? "",
    "image/png",
  );
  if (status.type === "incomplete") return null;

  const running = status.type === "running";
  const failed = !running && Boolean(result?.error);
  const file = result?.path
    ? {
        path: result.path,
        mime: "image/png",
        bytes: result.bytes ?? 0,
      }
    : undefined;

  return (
    <CollapsibleRoot
      data-slot="media-tool"
      defaultOpen={Boolean(result?.path)}
      className="my-2 flex w-full max-w-none flex-col gap-2.5"
    >
      <CollapsibleTrigger className="group/trigger flex w-full items-start gap-2.5 text-start">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
          <span
            className={cn(
              field,
              "text-foreground/80 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs",
            )}
          >
            {args.action === "video_frame" ? (
              <FilmIcon className="text-muted-foreground size-3 shrink-0" />
            ) : (
              <ImageIcon className="text-muted-foreground size-3 shrink-0" />
            )}
            {t("media.title")}
            <span className={cn(mono, "text-muted-foreground")}>
              {args.action}
            </span>
          </span>
          <div className="text-muted-foreground text-xs">
            {running ? (
              <ShimmerLabel className="relative inline-block leading-none">
                {t("media.running")}
              </ShimmerLabel>
            ) : failed ? (
              <span className="text-destructive fade-in animate-in duration-300">
                {t("media.failed")}
              </span>
            ) : (
              <span className="fade-in animate-in duration-300">
                {result?.width && result?.height
                  ? t("media.done", {
                      width: result.width,
                      height: result.height,
                    })
                  : t("media.doneSimple")}
              </span>
            )}
          </div>
        </div>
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
        <div className="flex flex-col gap-2.5">
          {url && (
            <img
              src={url}
              alt={result?.path ?? t("media.preview")}
              loading="lazy"
              className="border-border/60 bg-muted/30 max-h-96 w-auto max-w-full rounded-xl border object-contain"
            />
          )}
          {file && (
            <WorkspaceFileRow
              agent={result?.agent ?? ""}
              session={result?.session ?? ""}
              file={file}
            />
          )}
          {result?.error && (
            <pre
              className={cn(
                mono,
                "text-destructive max-h-72 overflow-auto leading-relaxed whitespace-pre-wrap",
              )}
            >
              {result.error}
            </pre>
          )}
          {!running && !result?.error && !result?.path && (
            <p className="text-muted-foreground text-xs">
              {t("media.noOutput")}
            </p>
          )}
        </div>
      </CollapsibleContent>
    </CollapsibleRoot>
  );
}

export const mediaToolkit: Toolkit = {
  media: {
    type: "backend",
    display: "standalone",
    render: MediaToolUI,
  },
};
