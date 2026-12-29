/** The composer's attachment adapter: the official image + text pair behind
 * an accept list that follows the current model. assistant-ui validates every
 * file against `accept` before it calls `add`, so the gate lives in the getter
 * and this wrapper only delegates. */

import {
  SimpleImageAttachmentAdapter,
  SimpleTextAttachmentAdapter,
  type Attachment,
  type AttachmentAdapter,
} from "@assistant-ui/react";
import i18n from "./i18n";
import {
  attachmentAccept,
  imageMimeType,
  isImageFileName,
  modelAcceptsImages,
} from "./model-capabilities";

const image = new SimpleImageAttachmentAdapter();
const text = new SimpleTextAttachmentAdapter();

/** Checked before FileReader creates a multi-megabyte base64 string. */
export const MAX_IMAGE_ATTACHMENT_BYTES = 8 * 1024 * 1024;
export const MAX_TEXT_ATTACHMENT_BYTES = 4 * 1024 * 1024;

/** OS surfaces can hand over a File with an empty or generic MIME type; the
 * name's extension decides what it is, and the guessed type keeps the image
 * data URL readable by the model. */
const isImageFile = (file: { name: string; type: string }): boolean =>
  file.type.startsWith("image/") || isImageFileName(file.name);

const withImageType = (file: File): File => {
  if (file.type.startsWith("image/")) return file;
  const type = imageMimeType(file.name);
  return type ? new File([file], file.name, { type }) : file;
};

/** The adapter that produced the attachment records it as `image`; a text-only
 * model can take the same SVG as text, where it becomes a document instead. */
const isImageAttachment = (attachment: Attachment): boolean =>
  attachment.type === "image";

export const attachmentsAdapter: AttachmentAdapter = {
  // A getter keeps the accept list in step with the picker's model.
  get accept() {
    return attachmentAccept();
  },
  add: async (state) => {
    const asImage = modelAcceptsImages() && isImageFile(state.file);
    const limit = asImage
      ? MAX_IMAGE_ATTACHMENT_BYTES
      : MAX_TEXT_ATTACHMENT_BYTES;
    if (state.file.size > limit)
      throw new Error(
        i18n.t("attachment.fileTooLarge", {
          mb: Math.round(limit / (1024 * 1024)),
        }),
      );
    return asImage
      ? image.add({ file: withImageType(state.file) })
      : text.add(state);
  },
  send: (attachment, options) => {
    if (!isImageAttachment(attachment)) return text.send(attachment, options);
    const file = attachment.file ? withImageType(attachment.file) : undefined;
    return image.send(file ? { ...attachment, file } : attachment, options);
  },
  remove: (attachment) =>
    isImageAttachment(attachment) ? image.remove() : text.remove(),
};
