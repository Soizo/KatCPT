import {
  AssistantRuntimeProvider,
  CompositeAttachmentAdapter,
  SimpleImageAttachmentAdapter,
  SimpleTextAttachmentAdapter,
  useLocalRuntime,
  type ChatModelAdapter,
} from "@assistant-ui/react"
import { Thread } from "@/components/assistant-ui/elements/thread.aui"
import { ThreadListSidebar } from "@/components/assistant-ui/elements/threadlist-sidebar.aui"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const mockModel: ChatModelAdapter = {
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

function App() {
  const runtime = useLocalRuntime(mockModel, {
    adapters: {
      attachments: new CompositeAttachmentAdapter([
        new SimpleImageAttachmentAdapter(),
        new SimpleTextAttachmentAdapter(),
      ]),
    },
  })

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <SidebarProvider className="h-dvh overflow-hidden">
        <ThreadListSidebar />
        <SidebarInset className="h-full min-h-0 overflow-hidden">
          <Thread />
        </SidebarInset>
      </SidebarProvider>
    </AssistantRuntimeProvider>
  )
}

export default App
