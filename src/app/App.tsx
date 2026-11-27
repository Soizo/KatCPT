import { useEffect, useState } from "react";
import {
  AssistantRuntimeProvider,
  useAuiState,
  useLocalRuntime,
} from "@assistant-ui/react";
import { Thread } from "@/components/assistant-ui/elements/thread.aui";
import { ThreadListItemRename } from "@/components/assistant-ui/elements/thread-list.aui";
import { ThreadListSidebar } from "@/components/assistant-ui/elements/threadlist-sidebar.aui";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { AgentSelector } from "./agent-selector";
import { ComposerModelSelector } from "./model-selector";
import { mockModel, runtimeOptions } from "./runtime";
import { SettingsPage, type Prefs } from "./settings-page";

const PREFS_KEY = "katcpt:prefs";

const readPrefs = (): Prefs => {
  try {
    return {
      sidebarCollapsed: false,
      theme: "system",
      ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}"),
    };
  } catch {
    return { sidebarCollapsed: false, theme: "system" };
  }
};

/** Suppress the registry's pulsing dot entirely; the streaming text's own
 * caret carries the "generating" cue once words start arriving. */
const NoIndicator = () => null;

/** Current thread title beside the sidebar toggle; double-click to rename. */
const ThreadTitle = () => {
  const title = useAuiState((s) => s.threadListItem.title);
  const [isRenaming, setIsRenaming] = useState(false);

  if (isRenaming) {
    return <ThreadListItemRename onDone={() => setIsRenaming(false)} />;
  }

  return (
    <span
      data-slot="aui_app-toolbar-title"
      className="min-w-0 truncate text-sm font-medium"
      onDoubleClick={() => setIsRenaming(true)}
    >
      {title || "New Chat"}
    </span>
  );
};

/** Page shell: thread list on the left, chat on the right. Components come from the registry. */
function App() {
  const runtime = useLocalRuntime(mockModel, runtimeOptions);
  const [view, setView] = useState<"chat" | "settings">("chat");
  const [prefs, setPrefs] = useState<Prefs>(readPrefs);

  useEffect(() => {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    window.dispatchEvent(
      new CustomEvent("katcpt:theme", { detail: prefs.theme }),
    );
  }, [prefs]);

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      {view === "settings" ? (
        <SettingsPage
          prefs={prefs}
          onPrefsChange={setPrefs}
          onBack={() => setView("chat")}
        />
      ) : (
        <SidebarProvider
          defaultOpen={!prefs.sidebarCollapsed}
          className="h-dvh overflow-hidden"
        >
          <ThreadListSidebar
            header={<AgentSelector />}
            onSettings={() => setView("settings")}
          />
          <SidebarInset className="h-full min-h-0 overflow-hidden">
            <header
              data-slot="aui_app-toolbar"
              className="flex items-center gap-2 px-2 pt-2"
            >
              <SidebarTrigger className="text-muted-foreground shrink-0" />
              <ThreadTitle />
            </header>
            <div data-slot="aui_app-thread" className="min-h-0 flex-1">
              <Thread
                components={{
                  ComposerExtra: ComposerModelSelector,
                  Indicator: NoIndicator,
                }}
              />
            </div>
          </SidebarInset>
        </SidebarProvider>
      )}
    </AssistantRuntimeProvider>
  );
}

export default App;
