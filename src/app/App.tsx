import { AssistantRuntimeProvider, useLocalRuntime } from "@assistant-ui/react"
import { Thread } from "@/components/assistant-ui/elements/thread.aui"
import { ThreadListSidebar } from "@/components/assistant-ui/elements/threadlist-sidebar.aui"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { mockModel, runtimeOptions } from "./runtime"

function App() {
  const runtime = useLocalRuntime(mockModel, runtimeOptions)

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
