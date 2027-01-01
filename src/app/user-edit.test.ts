import { describe, expect, it } from "vitest";
import type { CompleteAttachment, ThreadMessage } from "@assistant-ui/react";
import {
  buildUserEditPayload,
  commandAttachmentOf,
  hasUserMessageBody,
  isCommandAttachment,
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
      custom: { quote: "legacy", command: { name: "old" } },
      quote: { text: "q", messageId: "m1" },
    });
    expect(payload.content).toEqual([
      { type: "text", text: "summarize" },
      { type: "data", name: "command", data: { name: "compact" } },
    ]);
    expect(payload.attachments).toEqual([fileAttachment]);
    expect(payload.custom).toEqual({ quote: { text: "q", messageId: "m1" } });
  });

  it("writes a newly added quote and really removes a dismissed quote", () => {
    const added = buildUserEditPayload({
      text: "look at this",
      command: null,
      attachments: [],
      custom: {},
      quote: { text: "quoted", messageId: "m2" },
    });
    expect(added.custom.quote).toEqual({ text: "quoted", messageId: "m2" });

    const removed = buildUserEditPayload({
      text: "look at this",
      command: null,
      attachments: [],
      custom: { quote: { text: "old quote", messageId: "m1" }, other: 1 },
      quote: undefined,
    });
    expect(removed.custom).toEqual({ other: 1 });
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

  it("shows the action bar for attachment-only and image-only turns", () => {
    const message = (
      content: ThreadMessage["content"],
      attachments: CompleteAttachment[] = [],
    ): ThreadMessage =>
      ({
        role: "user",
        content,
        attachments,
        metadata: { custom: {} },
      }) as unknown as ThreadMessage;
    expect(hasUserMessageBody(message([{ type: "text", text: "hi" }]))).toBe(
      true,
    );
    expect(hasUserMessageBody(message([]))).toBe(false);
    expect(hasUserMessageBody(message([{ type: "text", text: "  " }]))).toBe(
      false,
    );
    // The composer keeps images beside the text, in attachments.
    expect(hasUserMessageBody(message([], [fileAttachment]))).toBe(true);
    expect(
      hasUserMessageBody(
        message([{ type: "image", image: "data:image/png;base64,AQID" }]),
      ),
    ).toBe(true);
    expect(
      hasUserMessageBody(
        message([{ type: "data", name: "command", data: { name: "compact" } }]),
      ),
    ).toBe(true);
  });
});
