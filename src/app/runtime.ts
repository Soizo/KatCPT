import {
  CompositeAttachmentAdapter,
  SimpleImageAttachmentAdapter,
  SimpleTextAttachmentAdapter,
  type ChatModelAdapter,
} from "@assistant-ui/react";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Mock model: echoes the question back two characters at a time, to show streaming. */
export const mockModel: ChatModelAdapter = {
  async *run({ messages, abortSignal }) {
    const last = messages.at(-1);
    const question = (last?.content ?? [])
      .map((part) => (part.type === "text" ? part.text : ""))
      .join("");

    const reply = `Local mock reply, no model is connected.

You said: "${question}"

Every piece of this UI comes from the official assistant-ui registry.`;

    for (let i = 0; i < reply.length; i += 2) {
      if (abortSignal.aborted) return;
      await sleep(10);
      yield {
        content: [{ type: "text" as const, text: reply.slice(0, i + 2) }],
      };
    }
  },
};

/** Without an attachment adapter the composer accepts files and silently drops them. */
export const runtimeOptions = {
  adapters: {
    attachments: new CompositeAttachmentAdapter([
      new SimpleImageAttachmentAdapter(),
      new SimpleTextAttachmentAdapter(),
    ]),
  },
};
