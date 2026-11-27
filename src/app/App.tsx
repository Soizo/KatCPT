import { useEffect, useState } from "react";
import {
  AssistantRuntimeProvider,
  useAuiState,
  useLocalRuntime,
} from "@assistant-ui/react";
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useNavigate,
} from "react-router";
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
      className="min-w-0 truncate text-sm font-medium"
      onDoubleClick={() => setIsRenaming(true)}
    >
      {title || t("chat.newChat")}
    </span>
  );
};

/** Chat page: thread list on the left, chat on the right. Components come from the registry. */
function ChatShell({ prefs }: { prefs: Prefs }) {
  const navigate = useNavigate();
  return (
    <SidebarProvider
      defaultOpen={!prefs.sidebarCollapsed}
      className="h-dvh overflow-hidden"
    >
      <ThreadListSidebar
        header={<AgentSelector />}
        onSettings={() => navigate("/settings")}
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
  );
}

/** Settings page wrapper: back returns to the chat route. */
function SettingsShell({
  prefs,
  onPrefsChange,
}: {
  prefs: Prefs;
  onPrefsChange: (prefs: Prefs) => void;
}) {
  const navigate = useNavigate();
  return (
    <SettingsPage
      prefs={prefs}
      onPrefsChange={onPrefsChange}
      onBack={() => navigate("/")}
    />
  );
}

/** App shell: prefs above the router so every page shares them; the runtime
 * stays mounted across navigation so threads survive route changes. */
function App() {
  const runtime = useLocalRuntime(mockModel, runtimeOptions);
  const [prefs, setPrefs] = useState<Prefs>(readPrefs);

  useEffect(() => {
    writePrefs(prefs);
    i18n.changeLanguage(prefs.language);
    window.dispatchEvent(
      new CustomEvent("katcpt:theme", { detail: prefs.theme }),
    );
  }, [prefs]);

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <BrowserRouter>
        <Routes>
          <Route
            path="/settings"
            element={<SettingsShell prefs={prefs} onPrefsChange={setPrefs} />}
          />
          <Route path="/" element={<ChatShell prefs={prefs} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AssistantRuntimeProvider>
  );
}

export default App;
