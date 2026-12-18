/* oxlint-disable react/only-export-components -- The renderer ships beside its tool entry. */
/** Image media for the conversation: view attachments or workspace images
 * through the model's vision path, collect remote images into the workspace,
 * rasterize SVGs, report dimensions and resize. Saved files stay readable
 * through the normal workspace row while the model gets a multimodal tool
 * result only when its model can read images. */

import { useTranslation } from "react-i18next";
import type { ToolCallMessagePartProps, Toolkit } from "@assistant-ui/react";
import { ImageIcon } from "lucide-react";
import { jsonSchema, tool } from "ai";
import { Image as PreviewImage } from "@/components/assistant-ui/elements/image";
import {
  mono,
  ShimmerLabel,
} from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import { errorMessage } from "./error-message";
import {
  collectedMediaPath,
  dataUrlMime,
  mediaNameFromUrl,
  mediaOutputPath,
  parseMediaSource,
} from "./media-source";
import { resilientFetch } from "./model-run";
import { setPinnedAttachment } from "./pinned-attachments";
import { rasterizeSvgToPngResult } from "./svg-image";
import { toolResultValue } from "./tool-output";
import { readSessionMessages } from "./user-data";
import {
  decodeBase64,
  encodeBase64,
  mimeFor,
  readWorkspaceFile,
  writeWorkspaceFiles,
} from "./workspace";
import { ToolCard } from "./tool-card";
import { useWorkspaceBlob } from "./workspace-blob";
import { WorkspaceFileRow } from "./workspace-file-row";

export type MediaAction =
  "view" | "fetch" | "svg_png" | "info" | "resize" | "pin" | "unpin";

export type MediaArgs = {
  action: MediaAction;
  source?: string;
  url?: string;
  width?: number;
};

export type MediaContentPart =
  | { type: "text"; text: string }
  | { type: "image"; image: string; mediaType?: string };

export type MediaToolResult = {
  content?: MediaContentPart[];
  path?: string;
  width?: number;
  height?: number;
  bytes?: number;
  error?: string;
  agent?: string;
  session?: string;
};

const MAX_SIDE = 2048;
const MIN_SIDE = 64;
const MAX_CAP = 4096;
const MAX_SOURCE_BYTES = 64 * 1024 * 1024;
const MAX_FETCH_BYTES = 10 * 1024 * 1024;

const MEDIA_DESCRIPTION = `Inspect and collect image media. User attachments are labeled in the conversation as [attachment id=<id> name=<name>]; reference one as "attachment:<id>". action view shows a source image to you (from "attachment:<id>" or a workspace path) and returns its details; fetch downloads an http(s) URL (10 MB max) into .katcpt/collected and returns the saved path; svg_png rasterizes an SVG source to PNG under .katcpt/media; info reports width, height, format and bytes; resize scales an image to fit width (maximum side, default 2048, capped at 4096) and saves a PNG under .katcpt/media; pin keeps an attachment in your prompt after its turn leaves the newest-turn window (source must be "attachment:<id>"); unpin removes it from that kept set. Reference saved images in a reply as ![description](/workspace/<path>).`;

const MEDIA_SCHEMA = jsonSchema<MediaArgs>({
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: ["view", "fetch", "svg_png", "info", "resize", "pin", "unpin"],
      description: "Which media operation to run.",
    },
    source: {
      type: "string",
      description:
        'An attachment reference such as "attachment:<id>", or a workspace path. Used by view, svg_png, info, resize, pin and unpin; pin and unpin require an attachment reference.',
    },
    url: {
      type: "string",
      description: "For fetch, the absolute http(s) URL to download.",
    },
    width: {
      type: "integer",
      description:
        "For resize or svg_png, the maximum output side in pixels (default 2048, capped at 4096).",
    },
  },
  required: ["action"],
});

type AttachmentRecord = {
  id?: string;
  name?: string;
  contentType?: string;
  content?: unknown[];
};

type MediaSource = {
  bytes: Uint8Array<ArrayBuffer>;
  name: string;
  mime: string;
  path?: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isSvg = (mime: string, name: string): boolean =>
  mime.split(";")[0]?.trim().toLowerCase() === "image/svg+xml" ||
  name.toLowerCase().endsWith(".svg");

const maxSideFor = (width?: number): number => {
  const value =
    typeof width === "number" && Number.isFinite(width)
      ? Math.round(width)
      : MAX_SIDE;
  return Math.min(Math.max(value, MIN_SIDE), MAX_CAP);
};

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

const dataUrlBytes = (url: string): Uint8Array<ArrayBuffer> => {
  const comma = url.indexOf(",");
  if (comma < 0) throw new Error("The data URL has no payload.");
  const meta = url.slice(0, comma);
  const body = url.slice(comma + 1);
  if (/;base64/i.test(meta)) return decodeBase64(body);
  return new TextEncoder().encode(decodeURIComponent(body));
};

const sourceFromAttachment = (attachment: AttachmentRecord): MediaSource => {
  const name =
    typeof attachment.name === "string" && attachment.name
      ? attachment.name
      : "media";
  const fallbackMime =
    (typeof attachment.contentType === "string" && attachment.contentType) ||
    mimeFor(name);
  for (const part of attachment.content ?? []) {
    if (!isRecord(part)) continue;
    if (part.type === "image" && typeof part.image === "string") {
      const mime = dataUrlMime(part.image) || fallbackMime;
      return { bytes: dataUrlBytes(part.image), name, mime };
    }
    if (
      part.type === "file" &&
      typeof part.data === "string" &&
      typeof part.mimeType === "string"
    ) {
      const filename =
        typeof part.filename === "string" && part.filename
          ? part.filename
          : name;
      return {
        bytes: part.data.startsWith("data:")
          ? dataUrlBytes(part.data)
          : decodeBase64(part.data),
        name: filename,
        mime: part.mimeType,
      };
    }
    if (part.type === "text" && typeof part.text === "string") {
      return {
        bytes: new TextEncoder().encode(part.text),
        name,
        mime: fallbackMime,
      };
    }
  }
  throw new Error("The attachment has no readable media.");
};

const resolveSource = async (
  agent: string,
  session: string,
  source: string,
): Promise<MediaSource> => {
  const parsed = parseMediaSource(source);
  if (parsed.kind === "attachment") {
    const attachment = await attachmentById(session, parsed.id);
    if (!attachment) throw new Error("The attachment was not found.");
    return sourceFromAttachment(attachment);
  }
  const path = parsed.path;
  const base64 = await readWorkspaceFile(agent, session, path);
  if (!base64) throw new Error("The workspace file was not found.");
  const bytes = decodeBase64(base64);
  if (bytes.byteLength > MAX_SOURCE_BYTES)
    throw new Error("The source file is too large.");
  return {
    bytes,
    name: path.split("/").at(-1) ?? "media",
    mime: mimeFor(path),
    path,
  };
};

const dataUrlFor = (source: { bytes: Uint8Array; mime: string }): string =>
  `data:${source.mime};base64,${encodeBase64(source.bytes)}`;

const svgSourceText = (source: MediaSource): string =>
  new TextDecoder().decode(source.bytes);

const readSvgDeclaredSize = (
  source: string,
): { width: number; height: number } => {
  const width = /\bwidth\s*=\s*["']\s*([\d.]+)/i.exec(source)?.[1];
  const height = /\bheight\s*=\s*["']\s*([\d.]+)/i.exec(source)?.[1];
  const box =
    /viewBox\s*=\s*["']\s*[-.\d]+\s+[-.\d]+\s+([\d.]+)\s+([\d.]+)/i.exec(
      source,
    );
  return {
    width: Math.round(Number(width ?? box?.[1] ?? 0)) || 0,
    height: Math.round(Number(height ?? box?.[2] ?? 0)) || 0,
  };
};

const measureBlob = async (
  blob: Blob,
): Promise<{ width: number; height: number }> => {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () =>
        reject(new Error("The image could not be decoded."));
      image.src = objectUrl;
    });
    return {
      width: image.naturalWidth || 0,
      height: image.naturalHeight || 0,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
};

const measureSource = async (
  source: MediaSource,
): Promise<{ width: number; height: number }> => {
  if (isSvg(source.mime, source.name)) {
    const declared = readSvgDeclaredSize(svgSourceText(source));
    try {
      const measured = await measureBlob(
        new Blob([source.bytes], { type: "image/svg+xml" }),
      );
      if (measured.width && measured.height) return measured;
    } catch {
      // Fall back to the SVG's own attributes below.
    }
    if (declared.width && declared.height) return declared;
    throw new Error("The SVG could not be decoded.");
  }
  if (!source.mime.startsWith("image/")) return { width: 0, height: 0 };
  return measureBlob(new Blob([source.bytes], { type: source.mime }));
};

const modelImageDataUrl = async (source: MediaSource): Promise<string> => {
  if (isSvg(source.mime, source.name)) {
    const rendered = await rasterizeSvgToPngResult(svgSourceText(source), {
      maxSide: MAX_SIDE,
    });
    return rendered.dataUrl;
  }
  if (!source.mime.startsWith("image/"))
    throw new Error("The source is not an image.");
  return dataUrlFor(source);
};

const rasterizeBlobToPng = async (
  source: MediaSource,
  maxSide: number,
): Promise<{ dataUrl: string; width: number; height: number }> => {
  if (typeof document === "undefined")
    throw new Error("Image rendering needs a document.");
  const objectUrl = URL.createObjectURL(
    new Blob([source.bytes], { type: source.mime }),
  );
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("The image could not be loaded."));
      image.src = objectUrl;
    });
    const width = image.naturalWidth || 1024;
    const height = image.naturalHeight || 1024;
    const scale = Math.min(1, maxSide / width, maxSide / height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No 2D canvas context is available.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return {
      dataUrl: canvas.toDataURL("image/png"),
      width: canvas.width,
      height: canvas.height,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
};

const dataUrlPayload = (dataUrl: string): Uint8Array =>
  decodeBase64(dataUrl.slice(dataUrl.indexOf(",") + 1));

const sourceLabel = (source: MediaSource): string =>
  source.path ? `/workspace/${source.path}` : source.name;

const saveRasterized = async (
  agent: string,
  session: string,
  sourceName: string,
  action: string,
  rendered: { dataUrl: string; width: number; height: number },
): Promise<{
  path: string;
  width: number;
  height: number;
  bytes: number;
}> => {
  const bytes = dataUrlPayload(rendered.dataUrl);
  const path = mediaOutputPath(sourceName, action, Date.now());
  await writeWorkspaceFiles(agent, session, [{ path, data: bytes }]);
  return {
    path,
    width: rendered.width,
    height: rendered.height,
    bytes: bytes.byteLength,
  };
};

/** The media tool factory. `vision` gates image parts in tool results: a
 * text-only model still gets paths and metadata, never an image payload. */
export const createMediaTool = ({
  agent,
  session,
  vision,
}: {
  agent: string;
  session: string;
  vision: boolean;
}) =>
  tool({
    description: MEDIA_DESCRIPTION,
    inputSchema: MEDIA_SCHEMA,
    // Without this, the AI SDK JSON-stringifies the raw result — base64 image
    // data URLs and all — into a tool message, blowing past provider input
    // limits. Send the content parts instead so vision models get file parts.
    toModelOutput: ({ output }) => toolResultValue(output),
    execute: async ({ action, source, url, width }) => {
      try {
        if (action === "fetch") {
          if (!url?.trim()) throw new Error("The URL is required.");
          let parsed: URL;
          try {
            parsed = new URL(url);
          } catch {
            throw new Error("The URL is not valid.");
          }
          if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
            throw new Error("Only http(s) URLs can be fetched.");
          const response = await resilientFetch(parsed.href);
          if (!response.ok)
            throw new Error(`The download failed (HTTP ${response.status}).`);
          const declared = Number(response.headers.get("content-length"));
          if (Number.isFinite(declared) && declared > MAX_FETCH_BYTES)
            throw new Error("The download is larger than 10 MB.");
          const bytes = new Uint8Array(await response.arrayBuffer());
          if (bytes.byteLength > MAX_FETCH_BYTES)
            throw new Error("The download is larger than 10 MB.");
          const name = mediaNameFromUrl(parsed.href);
          const header =
            response.headers
              .get("content-type")
              ?.split(";")[0]
              ?.trim()
              .toLowerCase() ?? "";
          const mime =
            header && header !== "application/octet-stream"
              ? header
              : mimeFor(name);
          const path = collectedMediaPath(parsed.href, mime);
          await writeWorkspaceFiles(agent, session, [{ path, data: bytes }]);
          const saved: MediaSource = { bytes, name, mime, path };
          const label = `Saved ${parsed.href} to /workspace/${path} (${mime}, ${bytes.byteLength} bytes). Use ![description](/workspace/${path}) to show it in a reply.`;
          if (vision && mime.startsWith("image/")) {
            try {
              const image = await modelImageDataUrl(saved);
              const size = await measureSource(saved).catch(() => ({
                width: 0,
                height: 0,
              }));
              return {
                content: [
                  { type: "text" as const, text: label },
                  {
                    type: "image" as const,
                    image,
                    mediaType: dataUrlMime(image) || "image/png",
                  },
                ],
                path,
                bytes: bytes.byteLength,
                ...(size.width && size.height ? size : {}),
                agent,
                session,
              };
            } catch (error) {
              return {
                content: [
                  {
                    type: "text" as const,
                    text: `${label} (The image copy could not be rendered: ${errorMessage(error)})`,
                  },
                ],
                path,
                bytes: bytes.byteLength,
                agent,
                session,
              };
            }
          }
          return {
            content: [{ type: "text" as const, text: label }],
            path,
            bytes: bytes.byteLength,
            agent,
            session,
          };
        }

        if (!source?.trim()) throw new Error("The source is required.");

        if (action === "pin" || action === "unpin") {
          const parsed = parseMediaSource(source);
          if (parsed.kind !== "attachment")
            throw new Error("Pin and unpin need an attachment:<id> source.");
          const attachment = await attachmentById(session, parsed.id);
          if (!attachment) throw new Error("The attachment was not found.");
          const name =
            typeof attachment.name === "string" && attachment.name
              ? attachment.name
              : "attachment";
          const pinned = action === "pin";
          await setPinnedAttachment(session, parsed.id, pinned);
          return {
            content: [
              {
                type: "text" as const,
                text: pinned
                  ? `Pinned ${name} (attachment:${parsed.id}); it stays in your prompt after its turn leaves the newest-turn window.`
                  : `Unpinned ${name} (attachment:${parsed.id}); it follows the normal history diet again.`,
              },
            ],
            agent,
            session,
          };
        }

        const resolved = await resolveSource(agent, session, source);

        if (action === "view") {
          if (
            !resolved.mime.startsWith("image/") &&
            !isSvg(resolved.mime, resolved.name)
          )
            throw new Error("The source is not an image.");
          const size = await measureSource(resolved);
          const line = `${sourceLabel(resolved)} — ${size.width}x${size.height}, ${resolved.mime}, ${resolved.bytes.byteLength} bytes.`;
          if (!vision) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: `${line} Vision is off for this model, so only the description is attached.`,
                },
              ],
              width: size.width,
              height: size.height,
              bytes: resolved.bytes.byteLength,
              agent,
              session,
            };
          }
          const image = await modelImageDataUrl(resolved);
          return {
            content: [
              { type: "text" as const, text: line },
              {
                type: "image" as const,
                image,
                mediaType: dataUrlMime(image) || "image/png",
              },
            ],
            width: size.width,
            height: size.height,
            bytes: resolved.bytes.byteLength,
            agent,
            session,
          };
        }

        if (action === "info") {
          const size = await measureSource(resolved);
          const details =
            size.width && size.height
              ? `${size.width}x${size.height}, ${resolved.mime}, ${resolved.bytes.byteLength} bytes`
              : `${resolved.mime}, ${resolved.bytes.byteLength} bytes`;
          return {
            content: [
              {
                type: "text" as const,
                text: `${sourceLabel(resolved)}: ${details}.`,
              },
            ],
            ...(size.width && size.height ? size : {}),
            bytes: resolved.bytes.byteLength,
            agent,
            session,
          };
        }

        if (action === "svg_png") {
          if (!isSvg(resolved.mime, resolved.name))
            throw new Error("The source is not an SVG.");
          const rendered = await rasterizeSvgToPngResult(
            svgSourceText(resolved),
            { maxSide: maxSideFor(width) },
          );
          const saved = await saveRasterized(
            agent,
            session,
            resolved.name,
            "svg_png",
            rendered,
          );
          return {
            content: [
              {
                type: "text" as const,
                text: `Rendered ${sourceLabel(resolved)} to /workspace/${saved.path} (${saved.width}x${saved.height}, ${saved.bytes} bytes). Use ![description](/workspace/${saved.path}) to show it in a reply.`,
              },
            ],
            ...saved,
            agent,
            session,
          };
        }

        // resize
        if (
          !resolved.mime.startsWith("image/") &&
          !isSvg(resolved.mime, resolved.name)
        )
          throw new Error("The source is not an image.");
        const rendered = isSvg(resolved.mime, resolved.name)
          ? await rasterizeSvgToPngResult(svgSourceText(resolved), {
              maxSide: maxSideFor(width),
            })
          : await rasterizeBlobToPng(resolved, maxSideFor(width));
        const saved = await saveRasterized(
          agent,
          session,
          resolved.name,
          "resize",
          rendered,
        );
        return {
          content: [
            {
              type: "text" as const,
              text: `Resized ${sourceLabel(resolved)} to /workspace/${saved.path} (${saved.width}x${saved.height}, ${saved.bytes} bytes). Use ![description](/workspace/${saved.path}) to show it in a reply.`,
            },
          ],
          ...saved,
          agent,
          session,
        };
      } catch (cause) {
        return {
          error: errorMessage(cause),
          agent,
          session,
        };
      }
    },
  });

export function MediaToolUI({
  args,
  result,
  status,
}: ToolCallMessagePartProps<MediaArgs, MediaToolResult>) {
  const { t } = useTranslation();
  const mime = result?.path ? mimeFor(result.path) : "image/png";
  const url = useWorkspaceBlob(
    result?.agent ?? "",
    result?.session ?? "",
    result?.path ?? "",
    mime,
  );
  if (status.type === "incomplete") return null;

  const running = status.type === "running";
  const failed = !running && Boolean(result?.error);
  const preview = url && mime.startsWith("image/") ? url : undefined;
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .filter(
      (part): part is { type: "text"; text: string } =>
        part?.type === "text" && typeof part.text === "string",
    )
    .map((part) => part.text)
    .join("\n");
  const file = result?.path
    ? { path: result.path, mime, bytes: result.bytes ?? 0 }
    : undefined;

  return (
    <ToolCard
      slot="media-tool"
      icon={<ImageIcon className="text-muted-foreground size-3 shrink-0" />}
      title={t("media.title")}
      detail={args?.action}
      status={
        running ? (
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
        )
      }
      hasDetails={Boolean(result?.path || text || result?.error)}
      defaultOpen={Boolean(result?.path)}
    >
      <div className="flex flex-col gap-2.5">
        {preview && (
          <PreviewImage.Root size="full" className="w-fit max-w-full">
            <PreviewImage.Zoom
              src={preview}
              alt={result?.path ?? t("media.preview")}
            >
              <PreviewImage.Preview
                src={preview}
                alt={result?.path ?? t("media.preview")}
                className="max-h-96 w-auto max-w-full"
              />
            </PreviewImage.Zoom>
          </PreviewImage.Root>
        )}
        {file && (
          <WorkspaceFileRow
            agent={result?.agent ?? ""}
            session={result?.session ?? ""}
            file={file}
          />
        )}
        {text && !file && (
          <pre
            className={cn(
              mono,
              "text-foreground/80 max-h-72 overflow-auto leading-relaxed whitespace-pre-wrap",
            )}
          >
            {text}
          </pre>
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
        {!running && !result?.error && !result?.path && !text && (
          <p className="text-muted-foreground text-xs">{t("media.noOutput")}</p>
        )}
      </div>
    </ToolCard>
  );
}

export const mediaToolkit: Toolkit = {
  media: {
    type: "backend",
    display: "standalone",
    render: MediaToolUI,
  },
};
