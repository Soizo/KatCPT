/** The normal user-message editor keeps text, attachments and at most one
 * command in separate slots, then puts them back into the transcript shape:
 * text in `content`, the command as a data part, everything else in
 * `attachments`. */

import type {
  Attachment,
  AttachmentAdapter,
  CompleteAttachment,
  PendingAttachment,
  QuoteInfo,
  ThreadMessage,
} from "@assistant-ui/react";
import type { CommandRecord } from "./command-message";

type UserContent = ThreadMessage["content"];
type UserPart = UserContent[number];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const commandPart = (attachment: Attachment): CommandRecord | undefined => {
  for (const part of attachment.content ?? []) {
    if (part.type !== "data" || part.name !== "command") continue;
    if (
      isRecord(part.data) &&
      typeof part.data.name === "string" &&
      part.data.name
    )
      return { name: part.data.name, args: "" };
  }
  return undefined;
};

/** A command the edit runtime lifted from `message.content` into a synthetic
 * attachment. */
export const commandAttachmentOf = (
  attachments: readonly Attachment[],
): { id: string; command: CommandRecord } | undefined => {
  for (const attachment of attachments) {
    const command = commandPart(attachment);
    if (command) return { id: attachment.id, command };
  }
  return undefined;
};

export const isCommandAttachment = (attachment: Attachment): boolean =>
  commandPart(attachment) !== undefined;

export type UserEditPayload = {
  content: UserContent;
  attachments: readonly CompleteAttachment[];
  custom: Record<string, unknown>;
};

/** Rebuild one edited user turn. A legacy `custom.command` is dropped because
 * the data part is now the single source of truth, and removing the command
 * must really remove the turn's command. `custom.quote` likewise follows the
 * edit composer's live quote (set when added, deleted when dismissed). */
export const buildUserEditPayload = ({
  text,
  command,
  attachments,
  custom,
  quote,
}: {
  text: string;
  command: CommandRecord | null;
  attachments: readonly CompleteAttachment[];
  custom: Record<string, unknown>;
  quote?: QuoteInfo;
}): UserEditPayload => {
  const content: UserPart[] = [];
  if (text) content.push({ type: "text", text });
  if (command)
    content.push({
      type: "data",
      name: "command",
      data: { name: command.name },
    });
  const nextCustom = { ...custom };
  delete nextCustom.command;
  if (quote && quote.text.trim()) nextCustom.quote = quote;
  else delete nextCustom.quote;
  return {
    content: content as UserContent,
    attachments: attachments.filter(
      (attachment) => !isCommandAttachment(attachment),
    ),
    custom: nextCustom,
  };
};

/** Pending composer attachments carry a File and no content until send. Turn
 * them into complete attachments before the edit appends its message. */
const isComplete = (attachment: Attachment): attachment is CompleteAttachment =>
  attachment.status.type === "complete";

export const prepareEditAttachments = async (
  attachments: readonly Attachment[],
  adapter: AttachmentAdapter,
  signal?: AbortSignal,
): Promise<CompleteAttachment[]> => {
  const complete: CompleteAttachment[] = [];
  for (const attachment of attachments) {
    if (isCommandAttachment(attachment)) continue;
    if (isComplete(attachment)) {
      complete.push(attachment);
      continue;
    }
    if (!attachment.file)
      throw new Error("An attachment has no file to prepare.");
    complete.push(
      await adapter.send(
        attachment as PendingAttachment,
        signal ? { signal } : undefined,
      ),
    );
  }
  return complete;
};

/** A compact body for the editor's textarea: command turns keep the chip and
 * the arguments, never the legacy `/name` prefix. */
export const userEditText = (
  message: ThreadMessage,
  command: CommandRecord | null,
): string => {
  if (!command) return "";
  const text = message.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
  if (text.startsWith(`/${command.name}`)) {
    const rest = text.slice(command.name.length + 1);
    return rest.startsWith(" ") ? rest.slice(1) : rest;
  }
  return text;
};

/** A text part is only kept when it carries something; an empty string still
 * counts as content in the composer's own send path. */
export const hasUserEditContent = (
  text: string,
  attachments: readonly Attachment[],
  command: CommandRecord | null,
): boolean => Boolean(text.trim() || command || attachments.length);

/** A user turn shows its action bar when anything renders: a non-empty text
 *  part, any non-text part, or an attachment. Image-only and attachment-only
 *  turns keep Copy/Edit/More even though their text bubble stays hidden. */
export const hasUserMessageBody = (message: ThreadMessage): boolean =>
  (message.attachments?.length ?? 0) > 0 ||
  message.content.some(
    (part) => part.type !== "text" || part.text.trim().length > 0,
  );
