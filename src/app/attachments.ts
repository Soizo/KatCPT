/** The composer's attachment adapter: the official image + text pair behind
 * an accept list that follows the current model. assistant-ui validates every
 * file against `accept` before it calls `add`, so the gate lives in the getter
 * and this wrapper only delegates. */

import {
  CompositeAttachmentAdapter,
  SimpleImageAttachmentAdapter,
  SimpleTextAttachmentAdapter,
  type AttachmentAdapter,
} from "@assistant-ui/react";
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
  add: (state) => composite.add(state),
  send: (attachment, options) => composite.send(attachment, options),
  remove: (attachment) => composite.remove(attachment),
};
