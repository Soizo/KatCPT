/** The composer's current model, published by the picker so non-React code
 * (the attachment adapter) can read its capabilities. Undefined until a
 * picker mounts; reads then stay permissive. */

import {
  SimpleImageAttachmentAdapter,
  SimpleTextAttachmentAdapter,
} from "@assistant-ui/react";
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

// The official adapters own the accept strings; one instance each, read once.
const textAccept = new SimpleTextAttachmentAdapter().accept;
const imageAccept = new SimpleImageAttachmentAdapter().accept;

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
];

export const isImageFileName = (name: string): boolean =>
  IMAGE_EXTENSIONS.some(([extension]) =>
    name.toLowerCase().endsWith(extension),
  );

export const imageMimeType = (name: string): string | undefined =>
  IMAGE_EXTENSIONS.find(([extension]) =>
    name.toLowerCase().endsWith(extension),
  )?.[1];

/** What the composer may offer: nothing for a model without file support,
 * otherwise the text list plus images when the model reads them. PDF, audio
 * and video stay out until an adapter can actually send them. */
export const attachmentAccept = (): string => {
  const capabilities = currentCapabilities();
  if (!capabilities.attachment) return "";
  if (!capabilities.inputs.includes("image")) return textAccept;
  const extensions = IMAGE_EXTENSIONS.map(([extension]) => extension);
  return `${imageAccept},${extensions.join(",")},${textAccept}`;
};
