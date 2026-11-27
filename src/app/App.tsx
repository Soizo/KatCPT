import { AssistantRuntimeProvider, useLocalRuntime } from "@assistant-ui/react";
import { Thread } from "@/components/assistant-ui/elements/thread.aui";
import { ThreadListSidebar } from "@/components/assistant-ui/elements/threadlist-sidebar.aui";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { ComposerModelSelector } from "./model-selector";
import { mockModel, runtimeOptions } from "./runtime";

/** Suppress the registry's pulsing dot entirely; the streaming text's own
 * caret carries the "generating" cue once words start arriving. */
const NoIndicator = () => null;

/** Page shell: thread list on the left, chat on the right. Components come from the registry. */
function App() {
  const runtime = useLocalRuntime(mockModel, runtimeOptions);

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <SidebarProvider className="h-dvh overflow-hidden">
        <ThreadListSidebar />
        <SidebarInset className="h-full min-h-0 overflow-hidden">
          <div className="flex items-center px-2 pt-2">
            <SidebarTrigger className="text-muted-foreground" />
          </div>
          <div className="min-h-0 flex-1">
            <Thread
              components={{
                ComposerExtra: ComposerModelSelector,
                Indicator: NoIndicator,
              }}
            />
          </div>
        </SidebarInset>
      </SidebarProvider>
    </AssistantRuntimeProvider>
  );
}

export default App;
