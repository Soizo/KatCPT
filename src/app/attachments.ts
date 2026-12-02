/** The composer's attachment adapter: the official image + text pair, gated
 * by the current model's catalog capabilities before a file is read. */

import {
  CompositeAttachmentAdapter,
  SimpleImageAttachmentAdapter,
  SimpleTextAttachmentAdapter,
  type AttachmentAdapter,
} from "@assistant-ui/react";
import { fileMatchesAccept } from "@assistant-ui/core/internal";
import i18n from "./i18n";
import { attachmentAccept } from "./model-capabilities";

const composite = new CompositeAttachmentAdapter([
  new SimpleImageAttachmentAdapter(),
  new SimpleTextAttachmentAdapter(),
]);

export const attachmentsAdapter: AttachmentAdapter = {
  // A getter keeps the accept list in step with the picker's model.
  get accept() {
    return attachmentAccept();
  },
  add({ file }) {
    const accept = attachmentAccept();
    if (!accept || !fileMatchesAccept(file, accept))
      throw new Error(i18n.t("attachment.unsupported"));
    return composite.add({ file });
  },
  send: (attachment, options) => composite.send(attachment, options),
  remove: (attachment) => composite.remove(attachment),
};
