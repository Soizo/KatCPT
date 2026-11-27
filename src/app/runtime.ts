import {
  CompositeAttachmentAdapter,
  SimpleImageAttachmentAdapter,
  SimpleTextAttachmentAdapter,
  type ChatModelAdapter,
} from "@assistant-ui/react"

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Local stand-in for a model: echoes the question back, one chunk at a time. */
export const mockModel: ChatModelAdapter = {
  async *run({ messages, abortSignal }) {
    const last = messages.at(-1)
    const question = (last?.content ?? [])
      .map((part) => (part.type === "text" ? part.text : ""))
      .join("")

    const reply = `这是本地 mock 回复，没有接任何模型。

你刚才说：「${question}」

界面上的每个零件都来自 assistant-ui 官方 registry，没有手写组件。`

    for (let i = 0; i < reply.length; i += 2) {
      if (abortSignal.aborted) return
      await sleep(10)
      yield { content: [{ type: "text" as const, text: reply.slice(0, i + 2) }] }
    }
  },
}

/** Without an attachment adapter the composer accepts files and drops them. */
export const runtimeOptions = {
  adapters: {
    attachments: new CompositeAttachmentAdapter([
      new SimpleImageAttachmentAdapter(),
      new SimpleTextAttachmentAdapter(),
    ]),
  },
}
