import { describe, expect, it } from "vitest";
import type {
  AttachmentAdapter,
  CompleteAttachment,
  PendingAttachment,
  ThreadMessage,
} from "@assistant-ui/react";
import {
  buildUserEditPayload,
  commandAttachmentOf,
  isCommandAttachment,
  prepareEditAttachments,
  userEditText,
} from "./user-edit";

const complete = (
  id: string,
  name: string,
  content: CompleteAttachment["content"],
): CompleteAttachment => ({
  id,
  type: "document",
  name,
  content,
  status: { type: "complete" },
});

const commandAttachment = complete("cmd", "command", [
  { type: "data", name: "command", data: { name: "compact" } },
]);

const fileAttachment = complete("file", "notes.txt", [
  { type: "text", text: "hello" },
]);

describe("user message editing", () => {
  it("finds the command attachment lifted from the message", () => {
    expect(isCommandAttachment(commandAttachment)).toBe(true);
    expect(commandAttachmentOf([fileAttachment, commandAttachment])).toEqual({
      id: "cmd",
      command: { name: "compact", args: "" },
    });
  });

  it("rebuilds content and drops the synthetic command attachment", () => {
    const payload = buildUserEditPayload({
      text: "summarize",
      command: { name: "compact", args: "" },
      attachments: [fileAttachment, commandAttachment],
      custom: { quote: "q", command: { name: "old" } },
    });
    expect(payload.content).toEqual([
      { type: "text", text: "summarize" },
      { type: "data", name: "command", data: { name: "compact" } },
    ]);
    expect(payload.attachments).toEqual([fileAttachment]);
    expect(payload.custom).toEqual({ quote: "q" });
  });

  it("removes the legacy command when the command slot is empty", () => {
    const payload = buildUserEditPayload({
      text: "plain",
      command: null,
      attachments: [],
      custom: { command: { name: "compact" } },
    });
    expect(payload.content).toEqual([{ type: "text", text: "plain" }]);
    expect(payload.custom).toEqual({});
  });

  it("keeps a legacy slash line out of the editor text", () => {
    const legacy = {
      role: "user",
      content: [{ type: "text", text: "/compact keep the tests" }],
      metadata: { custom: {} },
    } as unknown as ThreadMessage;
    expect(userEditText(legacy, { name: "compact", args: "" })).toBe(
      "keep the tests",
    );
  });

  it("prepares pending files through the adapter", async () => {
    const pending = {
      id: "pending",
      type: "document",
      name: "notes.txt",
      file: new File(["hello"], "notes.txt", { type: "text/plain" }),
      status: { type: "requires-action", reason: "composer-send" },
    } as PendingAttachment;
    const adapter = {
      accept: "text/plain",
      add: async () => pending,
      send: async (attachment: PendingAttachment) =>
        complete(attachment.id, attachment.name, [
          { type: "text", text: "hello" },
        ]),
      remove: async () => {},
    } as unknown as AttachmentAdapter;
    const prepared = await prepareEditAttachments([pending], adapter);
    expect(prepared[0]).toMatchObject({ id: "pending", name: "notes.txt" });
  });
});
