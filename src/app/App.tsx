import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  AssistantRuntimeProvider,
  AuiConfig,
  Tools,
  useAui,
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
import { AgentSelector } from "./agent-selector";
import { EmojiText } from "./emoji-text";
import { ComposerModelSelector } from "./model-selector";
import { chatModel, runtimeOptions } from "./runtime";
import { createSessionAdapter } from "./session-storage";
import { appToolkit } from "./toolkit";
import { TrafficLightRegion, ToolbarTrafficLights } from "./traffic-lights";
import { isMainWindow, openChatWindow, openPreferencesWindow } from "./windows";
import { onOtherWindowSessionMessagesChange } from "./window-sync";
import { useWindowEffects } from "./window-effects";
import { readWindowParams } from "./window-params";
import {
  readActiveSessionId,
  readAgents,
  readPrefs,
  readSessions,
  subscribeUserData,
  writeActiveSessionId,
  type Prefs,
} from "./user-data";

/** Suppress the registry's pulsing dot entirely; the streaming text's own
 * caret carries the "generating" cue once words start arriving. */
const NoIndicator = () => null;

/** The thread list keeps the order it loaded with. When a session's latest
 * activity moves it, reload the metadata so the sidebar follows the new
 * order; the store's own order is already newest activity first. */
const SessionOrderSync = ({ agentId }: { agentId: string }) => {
  const aui = useAui();
  const order = useSyncExternalStore(subscribeUserData, () =>
    readSessions(agentId)
      .map((session) => session.id)
      .join("|"),
  );
  const previous = useRef({ agentId, order });

  useEffect(() => {
    const last = previous.current;
    previous.current = { agentId, order };
    // The runtime already reloads when the adapter's agent changes.
    if (last.agentId !== agentId || last.order === order) return;
    void aui.threads.reload().catch(() => {});
  }, [agentId, aui, order]);

  return null;
};

/** A duplicated window follows the same session: when the running window
 * lands a message, reload the idle copy instead of showing a stale transcript. */
const SessionMessagesSync = ({ sessionId }: { sessionId?: string }) => {
  const aui = useAui();
  const running = useAuiState((state) => state.thread.isRunning);
  useEffect(() => {
    if (!sessionId) return;
    let disposed = false;
    let unlisten = () => {};
    void onOtherWindowSessionMessagesChange((id) => {
      if (disposed || id !== sessionId || running) return;
      void aui.threads.reloadMainThread().catch(() => {});
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    });
    return () => {
      disposed = true;
      unlisten();
    };
  }, [aui, running, sessionId]);
  return null;
};

/** Window shortcuts need the runtime: New Session switches this window in
 * place, while Duplicate Window opens the current session in a second view. */
const ChatShortcuts = ({ sessionId }: { sessionId?: string }) => {
  const aui = useAui();
  useEffect(() => {
    const newSession = () => {
      void aui.threads.switchToNewThread();
    };
    const duplicate = () => {
      try {
        openChatWindow(sessionId ? { sessionId } : { fresh: true });
      } catch (error) {
        console.error("chat window failed", error);
      }
    };
    window.addEventListener("katcpt:new-session", newSession);
    window.addEventListener("katcpt:duplicate-window", duplicate);
    return () => {
      window.removeEventListener("katcpt:new-session", newSession);
      window.removeEventListener("katcpt:duplicate-window", duplicate);
    };
  }, [aui, sessionId]);
  return null;
};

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

/** The chat shell: per-window stores and the effects both entries share. */
function App() {
  const prefs = useSyncExternalStore(subscribeUserData, readPrefs);
  useWindowEffects(prefs);
  return <ChatApp prefs={prefs} />;
}

/** The conversation window: per-agent session list and the chat runtime. */
function ChatApp({ prefs }: { prefs: Prefs }) {
  const agentId = useSyncExternalStore(
    subscribeUserData,
    () => readAgents().activeAgentId,
  );
  const adapter = useMemo(() => createSessionAdapter(agentId), [agentId]);
  const params = useMemo(() => readWindowParams(), []);
  // A created window carries its session in the URL; the launch window has
  // none and reopens the profile's last active session.
  const initialSessionId = (id: string) => {
    if (params.sessionId)
      return readSessions(id).some((session) => session.id === params.sessionId)
        ? params.sessionId
        : undefined;
    if (params.fresh) return undefined;
    return readActiveSessionId(id);
  };
  const [active, setActive] = useState(() => ({
    agentId,
    sessionId: initialSessionId(agentId),
  }));
  if (active.agentId !== agentId)
    setActive({ agentId, sessionId: initialSessionId(agentId) });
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
      // Only the launch window restores a session on the next start; extra
      // windows are views and must not fight over the stored id.
      if (isMainWindow()) writeActiveSessionId(agentId, id);
    },
  });

  return (
    <AssistantRuntimeProvider runtime={runtime} config={auiConfig}>
      <SessionOrderSync agentId={agentId} />
      <SessionMessagesSync sessionId={sessionId} />
      <ChatShortcuts sessionId={sessionId} />
      <ChatShell prefs={prefs} onPreferences={openPreferencesWindow} />
    </AssistantRuntimeProvider>
  );
}

export default App;
