import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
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
import {
  onSwitchChatAgent,
  registerChatAgent,
  setCurrentChatAgent,
  touchChatAgent,
} from "./chat-agents";
import {
  ComposerCommandProgress,
  ComposerCommandProvider,
  useSlashCommands,
} from "./commands";
import { ComposerToolsMenu } from "./composer-tools-menu";
import { ComposerModelSelector } from "./model-selector";
import { chatModel, runtimeOptions } from "./runtime";
import { SessionFindBar } from "./session-find";
import { createSessionAdapter } from "./session-storage";
import { appToolkit } from "./toolkit";
import { TrafficLightRegion, ToolbarTrafficLights } from "./traffic-lights";
import {
  CHAT_ADOPT_EVENT,
  CHAT_READY_EVENT,
  isChatWarmup,
  isMainWindow,
  openChatWindow,
  openPreferencesWindow,
} from "./windows";
import { emit, listen } from "@tauri-apps/api/event";
import { onOtherWindowSessionMessagesChange } from "./window-sync";
import { isMirrorEnabled } from "./window-mirror";
import { useWindowEffects } from "./window-effects";
import { readWindowParams } from "./window-params";
import {
  readActiveSessionId,
  readAgents,
  readPrefs,
  readSessions,
  subscribeUserData,
  writeActiveAgent,
  writeActiveSessionId,
  type Prefs,
} from "./user-data";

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
    void aui.threads.reload().catch(() => {});
  }, [agentId, aui, signature]);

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
      // The live mirror imports snapshots in place; a disk reload would remount
      // the runtime and clobber the mirrored state and draft.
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
}: {
  prefs: Prefs;
  agentId: string;
  onSelectAgent: (agentId: string) => void;
  onPreferences: () => void;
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
                <Thread
                  components={{
                    ComposerExtra: ComposerModelSelector,
                    ComposerMenuExtra: ComposerToolsMenu,
                    CommandProgress: ComposerCommandProgress,
                    Indicator: ThreadIndicator,
                  }}
                />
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
  const adapter = useMemo(() => createSessionAdapter(agentId), [agentId]);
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
    agentId,
    sessionId: initialSessionId(agentId),
  }));
  if (active.agentId !== agentId)
    setActive({ agentId, sessionId: initialSessionId(agentId) });
  // A hand-edited file may drop the stored session; fall back to a new one.
  const sessionId = readSessions(agentId).some((s) => s.id === active.sessionId)
    ? active.sessionId
    : undefined;

  const switchAgent = useCallback(
    (id: string) => {
      if (id === agentId) return;
      setAgentId(id);
      setActive({ agentId: id, sessionId: initialSessionId(id) });
      // The launch window is the only one that restores an agent on the next
      // start; extra windows keep their own choice.
      if (isMainWindow()) writeActiveAgent(id);
    },
    [agentId, initialSessionId],
  );

  // A deleted or renamed agent can no longer back this window.
  useEffect(() => {
    if (agents.some((agent) => agent.id === agentId)) return;
    const stored = readAgents().activeAgentId;
    const fallback = agents.some((agent) => agent.id === stored)
      ? stored
      : agents[0]?.id;
    if (fallback && fallback !== agentId) switchAgent(fallback);
  }, [agents, agentId, switchAgent]);

  // Report this window's agent and make focus the signal for Agent Edit.
  useEffect(() => {
    setCurrentChatAgent(agentId);
    let disposed = false;
    let unlisten = () => {};
    const current = getCurrentWebviewWindow();
    // Registration is an async command; a newly created window can receive
    // its first focus event before the label is known, so touch once after it
    // lands if this window is focused.
    void registerChatAgent(agentId).then(() => {
      if (disposed) return;
      void current
        .isFocused()
        .then((focused) => {
          if (focused) touchChatAgent();
        })
        .catch(() => {});
    });
    void current
      .onFocusChanged(({ payload }) => {
        if (payload) touchChatAgent();
      })
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      });
    return () => {
      disposed = true;
      unlisten();
    };
  }, [agentId]);

  // Preferences picked this window for an agent with no existing window.
  useEffect(() => {
    let disposed = false;
    let unlisten = () => {};
    void onSwitchChatAgent((id) => {
      if (agents.some((agent) => agent.id === id)) switchAgent(id);
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    });
    return () => {
      disposed = true;
      unlisten();
    };
  }, [agents, switchAgent]);

  // A prewarmed spare announces itself ready, then waits to be adopted: the
  // opener sends the target agent/session and shows the window, so it opens
  // instantly without re-parsing the bundle.
  useEffect(() => {
    let disposed = false;
    let unlisten = () => {};
    const label = getCurrentWebviewWindow().label;
    if (isChatWarmup()) void emit(CHAT_READY_EVENT, { label }).catch(() => {});
    void listen<{
      label: string;
      agentId?: string;
      sessionId?: string;
    }>(CHAT_ADOPT_EVENT, (event) => {
      const payload = event.payload;
      if (disposed || payload?.label !== label) return;
      const state = readAgents();
      const target =
        payload.agentId && state.agents.some((a) => a.id === payload.agentId)
          ? payload.agentId
          : state.activeAgentId;
      setAgentId(target);
      setActive({ agentId: target, sessionId: payload.sessionId });
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    });
    return () => {
      disposed = true;
      unlisten();
    };
  }, []);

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
      <ActivityPublisher sessionId={sessionId} />
      <ChatShortcuts agentId={agentId} sessionId={sessionId} />
      <ChatShell
        prefs={prefs}
        agentId={agentId}
        onSelectAgent={switchAgent}
        onPreferences={openPreferencesWindow}
      />
    </AssistantRuntimeProvider>
  );
}

export default App;
