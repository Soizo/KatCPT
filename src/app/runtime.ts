import {
  CompositeAttachmentAdapter,
  SimpleImageAttachmentAdapter,
  SimpleTextAttachmentAdapter,
  type ChatModelAdapter,
} from "@assistant-ui/react";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 假模型：把问题原样回显，两个字一次吐出来，用来看流式效果。 */
export const mockModel: ChatModelAdapter = {
  async *run({ messages, abortSignal }) {
    const last = messages.at(-1);
    const question = (last?.content ?? [])
      .map((part) => (part.type === "text" ? part.text : ""))
      .join("");

    const reply = `这是本地 mock 回复，没有接任何模型。

你刚才说：「${question}」

界面上的每个零件都来自 assistant-ui 官方 registry，没有手写组件。`;

    for (let i = 0; i < reply.length; i += 2) {
      if (abortSignal.aborted) return;
      await sleep(10);
      yield {
        content: [{ type: "text" as const, text: reply.slice(0, i + 2) }],
      };
    }
  },
};

/** 没有附件适配器的话，加号能选文件，但选完会被静默丢掉。 */
export const runtimeOptions = {
  adapters: {
    attachments: new CompositeAttachmentAdapter([
      new SimpleImageAttachmentAdapter(),
      new SimpleTextAttachmentAdapter(),
    ]),
  },
};
