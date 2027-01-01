import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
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
import { ThinkingIndicator } from "@/components/assistant-ui/elements/thinking-indicator";
import { ThreadListItemRename } from "@/components/assistant-ui/elements/thread-list.aui";
import { ThreadListSidebar } from "@/components/assistant-ui/elements/threadlist-sidebar.aui";
import { TooltipIconButton } from "@/components/assistant-ui/elements/tooltip-icon-button";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { useTranslation } from "react-i18next";
import { HelpCircleIcon, SearchIcon } from "lucide-react";
import { ShimmerLabel } from "@/components/assistant-ui/elements/surfaces";
import { publishActivity, threadWaitingForAnswer } from "./session-activity";
import { AgentSelector } from "./agent-selector";
import { ChatAgentContext } from "./chat-agent-context";
import { setCurrentChatAgent } from "./chat-agents";
import {
  ComposerCommandProgress,
  ComposerCommandProvider,
  useSlashCommands,
} from "./commands";
import { ComposerToolsMenu } from "./composer-tools-menu";
import { ComposerModelSelector } from "./model-selector";
import { chatModel, runtimeOptions } from "./runtime";
import { SelectionQuote } from "./selection-quote";
import { SessionFindBar } from "./session-find";
import { SidebarResizeHandle } from "./sidebar-resize-handle";
import { clampSidebarWidth } from "./sidebar-width";
import { createSessionAdapter } from "./session-storage";
import { appToolkit } from "./toolkit";
import { TrafficLightRegion, ToolbarTrafficLights } from "./traffic-lights";
import { isMainWindow, openChatWindow, openPreferencesWindow } from "./windows";
import { onOtherWindowSessionMessagesChange } from "./window-sync";
import { isMirrorEnabled } from "./window-mirror";
import { useWindowEffects } from "./window-effects";
import { readWindowParams } from "./window-params";
import {
  invalidateSessionLogCache,
  readActiveSessionId,
  readAgents,
  readPrefs,
  readSessions,
  subscribeUserData,
  writeActiveAgent,
  writeActiveSessionId,
  type Prefs,
  readUserData,
  currentProfileId,
  switchLocalProfile,
  setDefaultProfileId,
} from "./user-data";
import { ProfileSwitcher } from "./profile-switcher";

/** A run can spend a while thinking before the first token; without this the
 * screen is empty and the only cue is the Stop control. Once text or
 * reasoning arrives the streaming caret takes over. While a question awaits an
 * answer, the cue becomes a breathing question mark instead. */
const ThreadIndicator = () => {
  const { t } = useTranslation();
  const questionPending = useAuiState((s) =>
    threadWaitingForAnswer(s.thread.messages),
  );
  if (questionPending) {
    return (
      <div
        data-slot="thinking-indicator"
        className="text-muted-foreground flex items-center gap-2 py-1 text-xs"
      >
        <HelpCircleIcon
          aria-hidden
          className="size-4 shrink-0 animate-pulse motion-reduce:animate-none"
        />
        <ShimmerLabel
          key="question"
          className="fade-in slide-in-from-bottom-1 animate-in relative inline-block min-w-0 truncate leading-tight duration-300"
        >
          {t("thread.questionPending")}
        </ShimmerLabel>
      </div>
    );
  }
  return (
    <ThinkingIndicator
      label={t("thread.thinking")}
      className="gap-2 py-1 text-xs"
    />
  );
};

/** Publish the active session's run/question activity so every window's sidebar
 * shows the same spinner or question mark, not just the focused session. */
const ActivityPublisher = ({ sessionId }: { sessionId?: string }) => {
  const isRunning = useAuiState((s) => s.thread.isRunning);
  const waiting = useAuiState((s) => threadWaitingForAnswer(s.thread.messages));
  useEffect(() => {
    if (sessionId) publishActivity(sessionId, isRunning, waiting);
  }, [sessionId, isRunning, waiting]);
  // On unmount or session switch, release only this window's contribution.
  useEffect(() => {
    if (!sessionId) return undefined;
    return () => publishActivity(sessionId, false, false);
  }, [sessionId]);
  return null;
};

/** The thread list keeps the metadata it loaded with. When a session's order
 * moves or its title changes (rename / auto-name in another window), reload the
 * metadata so the sidebar follows; the store's own order is newest activity
 * first. */
const SessionOrderSync = ({ agentId }: { agentId: string }) => {
  const aui = useAui();
  const signature = useSyncExternalStore(subscribeUserData, () =>
    readSessions(agentId)
      .map((session) => `${session.id}:${session.title}`)
      .join("|"),
  );
  const previous = useRef({ agentId, signature });

  useEffect(() => {
    const last = previous.current;
    previous.current = { agentId, signature };
    // The runtime already reloads when the adapter's agent changes.
    if (last.agentId !== agentId || last.signature === signature) return;
    // Local rename/auto-title already wrote the title into runtime items
    // optimistically; never reload the whole list (and interrupt the rename
    // input) for a change the runtime has already applied.
    if (document.querySelector('[data-slot="aui_thread-list-item-rename"]'))
      return;
    const sessions = readSessions(agentId);
    const runtime = aui.threads.getState();
    const itemsByRemote = new Map(
      runtime.threadItems.map((item) => [item.remoteId ?? item.id, item]),
    );
    const alreadyInSync =
      runtime.threadIds.length === sessions.length &&
      sessions.every((s) => {
        const item = itemsByRemote.get(s.id);
        return item !== undefined && (item.title ?? "") === (s.title ?? "");
      });
    if (alreadyInSync) return;
    void aui.threads.reload().catch(() => {});
  }, [agentId, aui, signature]);

  return null;
};

/** A duplicated window follows the same session: when another window writes
 * the transcript, drop stale cached baselines and either hand the update to
 * the live mirror (which imports repositories in place, including non-run
 * changes) or reload the idle main thread from disk. */
const SessionMessagesSync = ({ sessionId }: { sessionId?: string }) => {
  const aui = useAui();
  const running = useAuiState((state) => state.thread.isRunning);
  useEffect(() => {
    if (!sessionId) return;
    let disposed = false;
    let unlisten = () => {};
    void onOtherWindowSessionMessagesChange((id) => {
      if (disposed || id !== sessionId || running) return;
      invalidateSessionLogCache(id);
      if (isMirrorEnabled()) return;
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
const ChatShortcuts = ({
  agentId,
  sessionId,
}: {
  agentId: string;
  sessionId?: string;
}) => {
  const aui = useAui();
  useEffect(() => {
    const newSession = () => {
      void aui.threads.switchToNewThread();
    };
    const duplicate = () => {
      try {
        openChatWindow(
          sessionId ? { agentId, sessionId } : { agentId, fresh: true },
        );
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
  }, [agentId, aui, sessionId]);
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
      data-tauri-drag-region
      className="flex min-w-0 flex-1 items-center text-sm font-medium"
      // The title drags the window like the rest of the toolbar. Tauri toggles
      // maximize on the second mouseup inside a drag region, so stop that event
      // before it reaches the document listener.
      onMouseUp={(event) => {
        if (event.detail === 2) event.stopPropagation();
      }}
    >
      {/* Only the text itself renames on double-click; the empty flex space
          beside a short title is drag region, not a rename target. */}
      <span
        className="inline-block max-w-full truncate"
        onDoubleClick={() => setIsRenaming(true)}
      >
        {title || t("session.new")}
      </span>
    </span>
  );
};

/** The chat window. Preferences is a separate webview, so this shell only
 * ever renders the conversation and its sidebar. */
function ChatShell({
  prefs,
  agentId,
  onSelectAgent,
  onPreferences,
  onSelectProfile,
}: {
  prefs: Prefs;
  agentId: string;
  onSelectAgent: (agentId: string) => void;
  onPreferences: () => void;
  onSelectProfile: (profileId: string) => void;
}) {
  const { t } = useTranslation();
  const slash = useSlashCommands();
  const [findOpen, setFindOpen] = useState(false);
  const [findFocus, setFindFocus] = useState(0);
  const openFind = useCallback(() => {
    setFindOpen(true);
    setFindFocus((token) => token + 1);
  }, []);

  useEffect(() => {
    window.addEventListener("katcpt:find-in-session", openFind);
    return () => window.removeEventListener("katcpt:find-in-session", openFind);
  }, [openFind]);

  return (
    <SidebarProvider
      defaultOpen={!prefs.sidebarCollapsed}
      className="h-dvh overflow-hidden"
      style={
        {
          "--sidebar-width": `${clampSidebarWidth(prefs.sidebarWidth)}px`,
        } as CSSProperties
      }
    >
      <ThreadListSidebar
        header={
          <div
            data-tauri-drag-region="deep"
            className="-m-2 flex items-center gap-0 p-2"
          >
            <TrafficLightRegion />
            <div className="min-w-0 flex-1">
              <AgentSelector agentId={agentId} onSelect={onSelectAgent} />
            </div>
          </div>
        }
        onSettings={onPreferences}
        profileMenu={
          <ProfileSwitcher
            onSelectProfile={onSelectProfile}
            onManage={() => openPreferencesWindow({ section: "profiles" })}
          />
        }
      />
      <SidebarResizeHandle />
      <SidebarInset className="h-full min-h-0 overflow-hidden">
        <header
          data-slot="aui_app-toolbar"
          data-tauri-drag-region="deep"
          className="flex items-center gap-0 px-2"
        >
          <ToolbarTrafficLights />
          <SidebarTrigger
            aria-label={t("sidebar.toggle")}
            className="text-muted-foreground shrink-0"
          />
          <SessionTitle />
          <TooltipIconButton
            tooltip={t("find.title")}
            aria-label={t("find.title")}
            data-slot="aui_app-find-toggle"
            aria-expanded={findOpen}
            className="text-muted-foreground shrink-0"
            onClick={() => {
              if (findOpen) setFindOpen(false);
              else openFind();
            }}
          >
            <SearchIcon className="size-4" />
          </TooltipIconButton>
        </header>
        <div
          data-slot="aui_app-session"
          className="flex min-h-0 flex-1 flex-col"
        >
          {findOpen && (
            <SessionFindBar
              focusToken={findFocus}
              onClose={() => setFindOpen(false)}
            />
          )}
          <div className="min-h-0 flex-1">
            <ComposerCommandProvider value={slash}>
              <ChatAgentContext.Provider value={agentId}>
                <SelectionQuote>
                  <Thread
                    components={{
                      ComposerExtra: ComposerModelSelector,
                      ComposerMenuExtra: ComposerToolsMenu,
                      CommandProgress: ComposerCommandProgress,
                      Indicator: ThreadIndicator,
                    }}
                  />
                </SelectionQuote>
              </ChatAgentContext.Provider>
            </ComposerCommandProvider>
          </div>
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

/** The conversation window: its own agent, session list and chat runtime. */
function ChatApp({ prefs }: { prefs: Prefs }) {
  const params = useMemo(() => readWindowParams(), []);
  const agents = useSyncExternalStore(
    subscribeUserData,
    () => readAgents().agents,
  );
  const [agentId, setAgentId] = useState(() => {
    const requested = params.agentId;
    if (requested && agents.some((agent) => agent.id === requested))
      return requested;
    const stored = readAgents().activeAgentId;
    return agents.some((agent) => agent.id === stored)
      ? stored
      : (agents[0]?.id ?? "");
  });
  const profileId = useSyncExternalStore(subscribeUserData, currentProfileId);
  const adapter = useMemo(
    () => createSessionAdapter(agentId, profileId),
    [agentId, profileId],
  );
  // A created window carries its agent and session in the URL; the launch
  // window has neither and reopens the profile's last active pair.
  const initialSessionId = useCallback(
    (id: string) => {
      if (params.sessionId)
        return readSessions(id).some(
          (session) => session.id === params.sessionId,
        )
          ? params.sessionId
          : readActiveSessionId(id);
      if (params.fresh) return undefined;
      return readActiveSessionId(id);
    },
    [params.fresh, params.sessionId],
  );
  const [active, setActive] = useState(() => ({
    profileId,
    agentId,
    sessionId: initialSessionId(agentId),
  }));
  // Switching this window's Profile enters that Profile's active agent and
  // its last active session (or most recent session), never another window's.
  if (active.profileId !== profileId) {
    const data = readUserData();
    const profile =
      data.profiles.find((p) => p.id === profileId) ?? data.profiles[0];
    const nextAgentId = profile?.agents.some(
      (a) => a.id === profile.activeAgentId,
    )
      ? profile.activeAgentId
      : (profile?.agents[0]?.id ?? agentId);
    const sessionsForAgent = readSessions(nextAgentId);
    const storedSession = readActiveSessionId(nextAgentId);
    const nextSessionId =
      storedSession && sessionsForAgent.some((s) => s.id === storedSession)
        ? storedSession
        : sessionsForAgent[0]?.id;
    setAgentId(nextAgentId);
    setActive({
      profileId,
      agentId: nextAgentId,
      sessionId: nextSessionId,
    });
  } else if (active.agentId !== agentId) {
    setActive({
      profileId,
      agentId,
      sessionId: initialSessionId(agentId),
    });
  }
  // A hand-edited file may drop the stored session; fall back to a new one.
  const sessionId = readSessions(agentId).some((s) => s.id === active.sessionId)
    ? active.sessionId
    : undefined;

  const switchAgent = useCallback(
    (id: string) => {
      if (id === agentId) return;
      setAgentId(id);
      setActive({ profileId, agentId: id, sessionId: initialSessionId(id) });
      // The launch window is the only one that restores an agent on the next
      // start; extra windows keep their own choice.
      if (isMainWindow()) writeActiveAgent(id);
    },
    [agentId, profileId, initialSessionId],
  );

  const switchProfile = useCallback((nextProfileId: string) => {
    if (!switchLocalProfile(nextProfileId)) return;
    // Main window switching updates the stored cold-start default; Settings
    // target selector never calls this and never moves chat windows.
    if (isMainWindow()) void setDefaultProfileId(nextProfileId);
  }, []);

  // A deleted or renamed agent can no longer back this window.
  useEffect(() => {
    if (agents.some((agent) => agent.id === agentId)) return;
    const stored = readAgents().activeAgentId;
    const fallback = agents.some((agent) => agent.id === stored)
      ? stored
      : agents[0]?.id;
    if (fallback && fallback !== agentId) switchAgent(fallback);
  }, [agents, agentId, switchAgent]);

  // Keep this window's local fallback agent for sessions without sidecars.
  useEffect(() => {
    setCurrentChatAgent(agentId);
  }, [agentId]);

  const runtime = useRemoteThreadListRuntime({
    runtimeHook: useChatRuntime,
    adapter,
    threadId: sessionId,
    onThreadIdChange: (id) => {
      setActive((prev) => ({ ...prev, sessionId: id }));
      // Only the launch window restores a session on the next start; extra
      // windows are views and must not fight over the stored id.
      if (isMainWindow()) writeActiveSessionId(agentId, id);
    },
  });

  return (
    <AssistantRuntimeProvider runtime={runtime} config={auiConfig}>
      <SessionOrderSync agentId={agentId} />
      <SessionMessagesSync sessionId={sessionId} />
      <ActivityPublisher sessionId={sessionId} />
      <ChatShortcuts agentId={agentId} sessionId={sessionId} />
      <ChatShell
        prefs={prefs}
        agentId={agentId}
        onSelectAgent={switchAgent}
        onPreferences={() => openPreferencesWindow()}
        onSelectProfile={switchProfile}
      />
    </AssistantRuntimeProvider>
  );
}

export default App;
