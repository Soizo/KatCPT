/** The composer's current model, published by the picker so non-React code
 * (the attachment adapter) can read its capabilities. Undefined until a
 * picker mounts; reads then stay permissive. */

import { SimpleImageAttachmentAdapter } from "@assistant-ui/react";
import {
  modelCapabilities,
  subscribeCatalog,
  type ModelCapabilities,
} from "./model-catalog";

type CurrentModel = { providerId: string; modelId: string };

let current: CurrentModel | undefined;
const listeners = new Set<() => void>();

export const setCurrentModel = (providerId: string, modelId: string): void => {
  if (current?.providerId === providerId && current?.modelId === modelId)
    return;
  current = { providerId, modelId };
  listeners.forEach((listener) => listener());
};

export const readCurrentModel = (): CurrentModel | undefined => current;

export const subscribeCurrentModel = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Capabilities move with the picker's model and with a catalog refresh, so
 * a view that renders them subscribes to both. */
export const subscribeModelCapabilities = (listener: () => void) => {
  const offModel = subscribeCurrentModel(listener);
  const offCatalog = subscribeCatalog(listener);
  return () => {
    offModel();
    offCatalog();
  };
};

export const currentCapabilities = (): ModelCapabilities =>
  modelCapabilities(current?.providerId ?? "", current?.modelId ?? "");

// The official adapters own the image accept string; one instance, read once.
const imageAccept = new SimpleImageAttachmentAdapter().accept;

/** Text never needs a multimodal model: the text adapter turns the file into a
 * text part. Keep the list broad because OS MIME types are unreliable, then
 * fall back to extensions for the files that arrive with an empty type. */
const TEXT_MIME = [
  "text/*",
  "application/json",
  "application/xml",
  "application/xhtml+xml",
  "application/yaml",
  "application/x-yaml",
  "application/toml",
  "application/javascript",
  "application/typescript",
  "application/x-sh",
].join(",");

const TEXT_EXTENSIONS = [
  ".txt",
  ".md",
  ".markdown",
  ".mdx",
  ".rst",
  ".csv",
  ".tsv",
  ".json",
  ".jsonl",
  ".ndjson",
  ".yaml",
  ".yml",
  ".toml",
  ".ini",
  ".cfg",
  ".conf",
  ".env",
  ".xml",
  ".html",
  ".htm",
  ".css",
  ".scss",
  ".sass",
  ".less",
  ".js",
  ".mjs",
  ".cjs",
  ".jsx",
  ".ts",
  ".mts",
  ".cts",
  ".tsx",
  ".py",
  ".pyi",
  ".rb",
  ".go",
  ".rs",
  ".java",
  ".kt",
  ".kts",
  ".swift",
  ".c",
  ".h",
  ".cc",
  ".cpp",
  ".cxx",
  ".hpp",
  ".hh",
  ".cs",
  ".php",
  ".sh",
  ".bash",
  ".zsh",
  ".fish",
  ".ps1",
  ".bat",
  ".cmd",
  ".sql",
  ".graphql",
  ".gql",
  ".lua",
  ".pl",
  ".pm",
  ".r",
  ".m",
  ".mm",
  ".scala",
  ".clj",
  ".cljs",
  ".ex",
  ".exs",
  ".erl",
  ".hrl",
  ".hs",
  ".lhs",
  ".fs",
  ".fsx",
  ".dart",
  ".sol",
  ".asm",
  ".s",
  ".vue",
  ".svelte",
  ".astro",
  ".gitignore",
  ".gitattributes",
  ".editorconfig",
  ".npmrc",
  ".prettierrc",
  ".eslintrc",
  ".babelrc",
  ".svg",
];

const textAccept = `${TEXT_MIME},${TEXT_EXTENSIONS.join(",")}`;

/** OS pickers and drops can hand over a File with no MIME type (or a generic
 * one); the name's extension is then the only signal. The accept list carries
 * both MIME types and extensions so the composer core's check agrees. */
const IMAGE_EXTENSIONS: [extension: string, mimeType: string][] = [
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".gif", "image/gif"],
  [".webp", "image/webp"],
  [".heic", "image/heic"],
  [".heif", "image/heif"],
  [".avif", "image/avif"],
  [".bmp", "image/bmp"],
  [".svg", "image/svg+xml"],
];

export const isImageFileName = (name: string): boolean =>
  IMAGE_EXTENSIONS.some(([extension]) =>
    name.toLowerCase().endsWith(extension),
  );

export const imageMimeType = (name: string): string | undefined =>
  IMAGE_EXTENSIONS.find(([extension]) =>
    name.toLowerCase().endsWith(extension),
  )?.[1];

/** Text is a text part in the request, so every chat model can take it. Only
 * images need the catalog's file and vision flags. */
export const modelAcceptsImages = (): boolean => {
  const capabilities = currentCapabilities();
  return capabilities.attachment && capabilities.inputs.includes("image");
};

/** What the composer may offer: the broad text list on every model, plus
 * images when the model reads them. PDF, audio and video stay out until an
 * adapter can actually send them. */
export const attachmentAccept = (): string => {
  if (!modelAcceptsImages()) return textAccept;
  const extensions = IMAGE_EXTENSIONS.map(([extension]) => extension);
  return `${imageAccept},${extensions.join(",")},${textAccept}`;
};
