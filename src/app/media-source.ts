/** Pure naming and parsing helpers shared by the media tool and the history
 * diet. Keeping them free of Tauri and React lets the branchy pieces stay
 * testable without wiring a card or a session. */

import { workspacePathFromSrc } from "./workspace";

export type ParsedMediaSource =
  { kind: "attachment"; id: string } | { kind: "workspace"; path: string };

/** `attachment:<id>` or a workspace path (`/workspace/x.png`, `workspace/x.png`
 * or a bare relative path). Traversal is rejected before Rust sees it. */
export const parseMediaSource = (source: string): ParsedMediaSource => {
  const value = source.trim();
  if (!value) throw new Error("The media source is empty.");
  if (value.startsWith("attachment:")) {
    const id = value.slice("attachment:".length).trim();
    if (!id) throw new Error("The attachment reference has no id.");
    return { kind: "attachment", id };
  }
  const path = workspacePathFromSrc(value) ?? value.replace(/^workspace\//, "");
  if (
    !path ||
    path.startsWith("/") ||
    path.split("/").some((part) => part === "." || part === "..")
  ) {
    throw new Error("The workspace path is not valid.");
  }
  return { kind: "workspace", path };
};

export const dataUrlMime = (url: string): string => {
  const comma = url.indexOf(",");
  if (!url.startsWith("data:") || comma < 0) return "";
  return url.slice(5, comma).split(";")[0]?.trim().toLowerCase() ?? "";
};

const MIME_EXTENSION: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/avif": "avif",
  "image/bmp": "bmp",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/ogg": "ogg",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "text/html": "html",
  "text/markdown": "md",
  "application/json": "json",
};

export const mediaExtension = (mime: string): string =>
  MIME_EXTENSION[mime.split(";")[0]?.trim().toLowerCase() ?? ""] ?? "";

/** Short, stable hash (FNV-1a, 32-bit) for a URL-derived filename. */
export const urlHash = (value: string): string => {
  let hash = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
};

export const mediaNameFromUrl = (url: string): string => {
  try {
    const parsed = new URL(url);
    const name = parsed.pathname.split("/").filter(Boolean).at(-1);
    if (!name) return "download";
    try {
      return decodeURIComponent(name);
    } catch {
      return name;
    }
  } catch {
    return "download";
  }
};

const extensionFromName = (name: string): string => {
  const match = /\.([A-Za-z0-9]{1,6})$/.exec(name);
  return match?.[1]?.toLowerCase() ?? "";
};

/** Collected downloads keep one stable path per URL, so a repeat fetch
 * overwrites the same workspace file instead of piling copies up. */
export const collectedMediaPath = (url: string, mime: string): string => {
  const extension =
    mediaExtension(mime) || extensionFromName(mediaNameFromUrl(url)) || "bin";
  return `.katcpt/collected/${urlHash(url)}.${extension}`;
};

/** Rendered outputs sit under `.katcpt/media` beside Python's plots. */
export const mediaOutputPath = (
  sourceName: string,
  action: string,
  stamp: number,
): string => {
  const base =
    sourceName
      .replace(/\.[^.]+$/, "")
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "media";
  return `.katcpt/media/${base}-${action}-${stamp}.png`;
};

/** Stable text placeholders for media the model no longer needs to carry. */
export const mediaPlaceholder = (
  kind: "image" | "file",
  name: string,
  chars = 0,
): string =>
  kind === "image"
    ? `[earlier image omitted: ${name}]`
    : `[earlier file omitted: ${name}, ${chars} chars]`;
