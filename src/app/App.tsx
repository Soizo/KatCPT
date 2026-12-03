import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  AssistantRuntimeProvider,
  AuiConfig,
  Tools,
  useAuiState,
  useLocalRuntime,
  useRemoteThreadListRuntime,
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
import { EmojiText } from "./emoji-text";
import { ComposerModelSelector } from "./model-selector";
import { openExternal } from "./external-link";
import { applyFonts } from "./fonts";
import { loadCatalog } from "./model-catalog";
import { chatModel, runtimeOptions } from "./runtime";
import { createSessionAdapter } from "./session-storage";
import { appToolkit } from "./toolkit";
import { PreferencesPage } from "./preferences-page";
import { TrafficLightRegion, ToolbarTrafficLights } from "./traffic-lights";
import {
  onOtherWindowCatalogChange,
  onOtherWindowUserDataChange,
} from "./window-sync";
import { isPreferencesWindow, openPreferencesWindow } from "./windows";
import {
  readActiveSessionId,
  readAgents,
  readPrefs,
  readSessions,
  subscribeUserData,
  syncUserDataFromDisk,
  writeActiveSessionId,
  writePrefs,
  type Prefs,
} from "./user-data";

/** Suppress the registry's pulsing dot entirely; the streaming text's own
 * caret carries the "generating" cue once words start arriving. */
const NoIndicator = () => null;

/** Tool renderers; the model-facing tool definitions arrive with work mode. */
const auiConfig = AuiConfig({ tools: Tools({ toolkit: appToolkit }) });

/** Per-session runtime; the assistant-ui thread list around it supplies
 * history. */
const useChatRuntime = () => useLocalRuntime(chatModel, runtimeOptions);

/** Current session title beside the sidebar toggle; double-click to rename. */
const SessionTitle = () => {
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
      <EmojiText text={title || t("session.new")} />
    </span>
  );
};

/** The chat window. Preferences is a separate webview, so this shell only
 * ever renders the conversation and its sidebar. */
function ChatShell({
  prefs,
  onPreferences,
}: {
  prefs: Prefs;
  onPreferences: () => void;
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
            className="-m-2 flex items-center gap-0 p-2"
          >
            <TrafficLightRegion />
            <div className="min-w-0 flex-1">
              <AgentSelector />
            </div>
          </div>
        }
        onSettings={onPreferences}
      />
      <SidebarInset className="h-full min-h-0 overflow-hidden">
        <header
          data-slot="aui_app-toolbar"
          data-tauri-drag-region="deep"
          className="flex items-center gap-0 px-2"
        >
          <ToolbarTrafficLights />
          <SidebarTrigger className="text-muted-foreground shrink-0" />
          <SessionTitle />
        </header>
        <div data-slot="aui_app-session" className="min-h-0 flex-1">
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

/** Shared shell: preferences and the catalog belong to the app, not to one
 * window. The chat window mounts the assistant runtime; the Preferences
 * window renders the settings page alone. */
function App() {
  const prefs = useSyncExternalStore(subscribeUserData, readPrefs);
  const preferencesWindow = isPreferencesWindow();

  useEffect(() => {
    i18n.changeLanguage(prefs.language);
    document.documentElement.lang = prefs.language;
    applyFonts(prefs.fonts);
    window.dispatchEvent(
      new CustomEvent("katcpt:theme", { detail: prefs.theme }),
    );
  }, [prefs]);

  // Restore the cached provider catalog once; the picker reads names from it.
  useEffect(() => {
    void loadCatalog().catch(() => {});
  }, []);

  // The webview CSP blocks navigation, so external links ride the opener.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const anchor = (event.target as HTMLElement | null)?.closest?.("a[href]");
      const href = anchor?.getAttribute("href") ?? "";
      if (href.startsWith("https://") || href.startsWith("http://")) {
        event.preventDefault();
        openExternal(href);
      }
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  // Each webview keeps its own store cache; the other window's writes arrive
  // as events. Re-read once on mount too, in case a write landed before the
  // listener was registered.
  useEffect(() => {
    let disposed = false;
    const unlisteners: (() => void)[] = [];
    const track = (pending: Promise<() => void>) =>
      void pending.then((unlisten) => {
        if (disposed) unlisten();
        else unlisteners.push(unlisten);
      });
    track(onOtherWindowUserDataChange(() => void syncUserDataFromDisk()));
    track(onOtherWindowCatalogChange(() => void loadCatalog().catch(() => {})));
    void syncUserDataFromDisk();
    return () => {
      disposed = true;
      for (const unlisten of unlisteners) unlisten();
    };
  }, []);

  if (preferencesWindow)
    return <PreferencesPage prefs={prefs} onPrefsChange={writePrefs} />;

  return <ChatApp prefs={prefs} />;
}

/** The conversation window: per-agent session list and the chat runtime. */
function ChatApp({ prefs }: { prefs: Prefs }) {
  const agentId = useSyncExternalStore(
    subscribeUserData,
    () => readAgents().activeAgentId,
  );
  const adapter = useMemo(() => createSessionAdapter(agentId), [agentId]);
  const [active, setActive] = useState(() => ({
    agentId,
    sessionId: readActiveSessionId(agentId),
  }));
  if (active.agentId !== agentId)
    setActive({ agentId, sessionId: readActiveSessionId(agentId) });
  // A hand-edited file may drop the stored session; fall back to a new one.
  const sessionId = readSessions(agentId).some((s) => s.id === active.sessionId)
    ? active.sessionId
    : undefined;
  const runtime = useRemoteThreadListRuntime({
    runtimeHook: useChatRuntime,
    adapter,
    threadId: sessionId,
    onThreadIdChange: (id) => {
      setActive({ agentId, sessionId: id });
      writeActiveSessionId(agentId, id);
    },
  });

  return (
    <AssistantRuntimeProvider runtime={runtime} config={auiConfig}>
      <ChatShell prefs={prefs} onPreferences={openPreferencesWindow} />
    </AssistantRuntimeProvider>
  );
}

export default App;
