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
import { useTranslation } from "react-i18next";
import i18n from "./i18n";
import { AgentSelector } from "./agent-selector";
import { ComposerModelSelector } from "./model-selector";
import { mockModel, runtimeOptions } from "./runtime";
import { SettingsPage } from "./settings-page";
import { TrafficLightRegion, ToolbarTrafficLights } from "./traffic-lights";
import { readPrefs, writePrefs, type Prefs } from "./user-data";

/** Suppress the registry's pulsing dot entirely; the streaming text's own
 * caret carries the "generating" cue once words start arriving. */
const NoIndicator = () => null;

/** Current thread title beside the sidebar toggle; double-click to rename. */
const ThreadTitle = () => {
  const { t } = useTranslation();
  const title = useAuiState((s) => s.threadListItem.title);
  const [isRenaming, setIsRenaming] = useState(false);

  if (isRenaming) {
    return <ThreadListItemRename onDone={() => setIsRenaming(false)} />;
  }

  return (
    <span
      data-slot="aui_app-toolbar-title"
      data-tauri-drag-region="false"
      className="min-w-0 truncate text-sm font-medium"
      onDoubleClick={() => setIsRenaming(true)}
    >
      {title || t("chat.newChat")}
    </span>
  );
};

/** The whole app is one page: the chat view and the settings view swap in
 * place, no routes. Components come from the registry. */
function ChatShell({
  prefs,
  onSettings,
}: {
  prefs: Prefs;
  onSettings: () => void;
}) {
  return (
    <SidebarProvider
      defaultOpen={!prefs.sidebarCollapsed}
      className="h-dvh overflow-hidden"
    >
      <ThreadListSidebar
        header={
          <div
            data-tauri-drag-region="deep"
            className="-m-2 flex items-center gap-2 p-2"
          >
            <TrafficLightRegion />
            <div className="min-w-0 flex-1">
              <AgentSelector />
            </div>
          </div>
        }
        onSettings={onSettings}
      />
      <SidebarInset className="h-full min-h-0 overflow-hidden">
        <header
          data-slot="aui_app-toolbar"
          data-tauri-drag-region="deep"
          className="flex items-center gap-2 px-2 pt-2 pb-2"
        >
          <ToolbarTrafficLights />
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
  );
}

/** App shell: prefs above everything so both views share them; the runtime
 * stays mounted across the view swap so threads survive it. */
function App() {
  const runtime = useLocalRuntime(mockModel, runtimeOptions);
  const [prefs, setPrefs] = useState<Prefs>(readPrefs);
  const [view, setView] = useState<"chat" | "settings">("chat");

  useEffect(() => {
    writePrefs(prefs);
    i18n.changeLanguage(prefs.language);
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
        <ChatShell prefs={prefs} onSettings={() => setView("settings")} />
      )}
    </AssistantRuntimeProvider>
  );
}

export default App;
