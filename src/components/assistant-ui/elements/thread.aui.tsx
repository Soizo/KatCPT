"use client";

import { useTranslation } from "react-i18next";

import {
  ComposerCommandProvider,
  useComposerCommandController,
  useSlashCommands,
  type ComposerCommandController,
} from "@/app/commands";
import {
  commandBodyOf,
  commandOf,
} from "@/app/command-message";
import { CommandChip } from "@/app/command-chip";
import { ConnectionBanner } from "@/app/connection-banner";
import { UserEditMessage } from "@/app/edit-user-message";
import {
  AttachmentPlugin,
  ClipboardPlugin,
  ComposerSubmitPlugin,
  SessionFocusPlugin,
} from "@/app/lexical-plugins";
import {
  ComposerQuoteChip,
  MessageQuoteBlock,
  QuoteSelectionToolbar,
} from "@/app/quote-ui";
import { CommandDirectiveChip, SlashTrigger } from "@/app/slash-menu";
import { LexicalComposerInput } from "@assistant-ui/react-lexical";
import { RevealMessageConsumer } from "@/app/reveal-message";
import { ScrollMemoryConsumer } from "@/app/scroll-memory";
import { MirrorSync } from "@/app/window-mirror";
import {
  getPlayingSpeech,
  isSpeechConfigured,
  playSpeech,
  stopSpeech,
  subscribeSpeech,
} from "@/app/speech";
import { subscribeUserData } from "@/app/user-data";
import { forkSession } from "@/app/session-duplicate";
import { interruptSessionRun } from "@/app/run-control";
import { copyTail, waitForHeadChange } from "@/app/thread-wait";
import { hasUserMessageBody } from "@/app/user-edit";
import { publishMessageUndo } from "@/app/message-undo";
import { MessageUndoBar } from "@/app/message-undo-bar";
import {
  parseMessageSource,
  serializeMessageSource,
  type MessageSourceError,
} from "@/app/message-source";
import {
  ComposerAddAttachment,
  ComposerAttachments,
  UserMessageAttachments,
} from "@/components/assistant-ui/elements/attachment.aui";
import { ConversationMapAui } from "@/components/assistant-ui/elements/conversation-map.aui";
import { File, getFileHref } from "@/components/assistant-ui/elements/file";
import { ThreadFollowupSuggestions } from "@/components/assistant-ui/elements/follow-up-suggestions.aui";
import { Image as MessageImage } from "@/components/assistant-ui/elements/image";
import { MarkdownText } from "@/components/assistant-ui/elements/markdown-text";
import {
  Reasoning,
  ReasoningContent,
  ReasoningRoot,
  ReasoningText,
  ReasoningTrigger,
} from "@/components/assistant-ui/elements/reasoning.aui";
import { ToolFallback } from "@/components/assistant-ui/elements/tool-fallback.aui";
import {
  ToolGroupContent,
  ToolGroupRoot,
  ToolGroupTrigger,
} from "@/components/assistant-ui/elements/tool-group.aui";
import { TooltipIconButton } from "@/components/assistant-ui/elements/tooltip-icon-button";
import { field, floating, mono } from "./surfaces";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { isScrollToBottomVisible } from "@/app/scroll-to-bottom";
import {
  ActionBarMorePrimitive,
  ActionBarPrimitive,
  AuiIf,
  type AssistantState,
  type CreateAppendMessage,
  BranchPickerPrimitive,
  ComposerPrimitive,
  ErrorPrimitive,
  groupPartByType,
  MessagePrimitive,
  QueueItemPrimitive,
  SuggestionPrimitive,
  ThreadPrimitive,
  type FileMessagePartComponent,
  type ImageMessagePartComponent,
  type TextMessagePartComponent,
  type ThreadMessage,
  type ToolCallMessagePartComponent,
  useAui,
  useAuiState,
  useThreadViewport,
  useThreadViewportStore,
} from "@assistant-ui/react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  AudioLinesIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CodeXmlIcon,
  CopyIcon,
  GitForkIcon,
  MicIcon,
  Minimize2Icon,
  MoreHorizontalIcon,
  PencilIcon,
  PhoneIcon,
  RefreshCwIcon,
  TrashIcon,
  TriangleAlertIcon,
  Loader2Icon,
  SquareIcon,
  PlayIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
  Volume2Icon,
  XIcon,
} from "lucide-react";
import { ContextMenu as ContextMenuPrimitive } from "radix-ui";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type FC,
  type FormEvent,
  type PropsWithChildren,
} from "react";

export type ThreadGroupPart = MessagePrimitive.GroupedParts.GroupPart;

const DefaultToolGroup: FC<PropsWithChildren<{ group: ThreadGroupPart }>> = ({
  group,
  children,
}) => {
  const [open, setOpen] = useState(false);

  return (
    <ToolGroupRoot
      variant="ghost"
      open={open || group.counts.requiresAction > 0}
      onOpenChange={setOpen}
    >
      <ToolGroupTrigger
        count={group.indices.length}
        active={group.status.type === "running"}
      />
      <ToolGroupContent>{children}</ToolGroupContent>
    </ToolGroupRoot>
  );
};

const shouldShowComposerResume = (s: AssistantState) =>
  !!s.thread.canResume && s.composer.type === "thread" && s.composer.isEmpty;

const reasoningDuration = (timing: ThreadGroupPart["timing"]) =>
  timing?.completedAt === undefined
    ? undefined
    : Math.round((timing.completedAt - timing.startedAt) / 1000);

/**
 * Optional component overrides for the thread. `AssistantMessage` and
 * `Welcome` replace whole sections; the message slots override tool calls,
 * part groups, and the pending indicator. Tool UIs registered
 * by name (toolkit `render`, `useAssistantDataUI`) take precedence over
 * `ToolFallback`. When `TaskGroup` is set, tool calls that carry a nested
 * conversation and have no registered UI render through it instead of the
 * tool group; without it they render like any other tool call.
 * `ComposerExtra` renders in the composer's action row beside the attach
 * button.
 */
export type ThreadComponents = {
  AssistantMessage?: ComponentType | undefined;
  Welcome?: ComponentType | undefined;
  Indicator?: ComponentType | undefined;
  ToolFallback?: ToolCallMessagePartComponent | undefined;
  ToolGroup?:
    | ComponentType<PropsWithChildren<{ group: ThreadGroupPart }>>
    | undefined;
  ReasoningGroup?:
    | ComponentType<PropsWithChildren<{ group: ThreadGroupPart }>>
    | undefined;
  TaskGroup?: ComponentType<{ group: ThreadGroupPart }> | undefined;
  ComposerExtra?: ComponentType | undefined;
  /** Extra items inside the Upload and tools menu, after the stock one. */
  ComposerMenuExtra?: ComponentType | undefined;
  /** A command running after its turn was sent; rendered after the messages. */
  CommandProgress?: ComponentType | undefined;
};

const messageGroupBy = groupPartByType({
  reasoning: ["group-chainOfThought", "group-reasoning"],
  "tool-call": ["group-chainOfThought", "group-tool"],
  "standalone-tool-call": [],
});

type ThreadGroupKey =
  | "group-chainOfThought"
  | "group-reasoning"
  | "group-tool"
  | "group-task";

const TASK_GROUP_PATH: readonly ThreadGroupKey[] = [
  "group-chainOfThought",
  "group-task",
];

const taskAwareGroupBy = (
  part: Parameters<typeof messageGroupBy>[0],
  context?: Parameters<typeof messageGroupBy>[1],
): readonly ThreadGroupKey[] => {
  const path = messageGroupBy(part, context);
  return part.type === "tool-call" &&
    part.messages !== undefined &&
    path.length > 0 &&
    !context?.toolUIs?.[part.toolName]?.length
    ? TASK_GROUP_PATH
    : path;
};

export type ThreadProps = {
  components?: ThreadComponents | undefined;
  autoFocus?: boolean | undefined;
};

const EMPTY_COMPONENTS: ThreadComponents = {};

const ThreadComponentsContext =
  createContext<ThreadComponents>(EMPTY_COMPONENTS);

/** Which message's current edit session opened the raw source editor. */
const RawEditContext = createContext<{
  rawEditId: string | null;
  setRawEditId: (id: string | null) => void;
}>({ rawEditId: null, setRawEditId: () => {} });

// Startup exposes a loading placeholder thread; treat it as a new chat so
// the composer mounts centered. Loads after startup keep the docked layout.
const isNewChatView = (s: AssistantState) =>
  s.thread.messages.length === 0 &&
  (!s.thread.isLoading || s.threads.isLoading);

// A switched thread that is still fetching its history: skeleton, not welcome.
const isHistoryLoadingView = (s: AssistantState) =>
  s.thread.messages.length === 0 &&
  s.thread.isLoading &&
  !s.thread.isDisabled &&
  !s.threads.isLoading;

const ThreadHistorySkeleton: FC = () => {
  const { t } = useTranslation();
  return (
  <div
    data-slot="aui_thread-history-skeleton"
    role="status"
    className="animate-in fade-in fill-mode-both flex flex-col gap-y-6 [animation-delay:150ms] [animation-duration:200ms]"
  >
    <span className="sr-only">{t("thread.loading")}</span>
    <Skeleton className="ml-auto h-9 w-2/5 rounded-xl motion-reduce:animate-none" />
    <div className="flex flex-col gap-y-2">
      <Skeleton className="h-4 w-11/12 motion-reduce:animate-none" />
      <Skeleton className="h-4 w-4/5 motion-reduce:animate-none" />
      <Skeleton className="h-4 w-3/5 motion-reduce:animate-none" />
    </div>
    <Skeleton className="ml-auto h-9 w-1/3 rounded-xl motion-reduce:animate-none" />
    <div className="flex flex-col gap-y-2">
      <Skeleton className="h-4 w-10/12 motion-reduce:animate-none" />
      <Skeleton className="h-4 w-2/3 motion-reduce:animate-none" />
    </div>
  </div>
  );
};

export const Thread: FC<ThreadProps> = ({
  components = EMPTY_COMPONENTS,
  autoFocus = true,
}) => {
  const isEmpty = useAuiState(isNewChatView);

  return (
    <ThreadComponentsContext.Provider value={components}>
      <ThreadRoot isEmpty={isEmpty} autoFocus={autoFocus} />
    </ThreadComponentsContext.Provider>
  );
};

const ThreadRoot: FC<{ isEmpty: boolean; autoFocus: boolean }> = ({
  isEmpty,
  autoFocus,
}) => {
  const {
    Welcome = ThreadWelcome,
    CommandProgress,
  } = useContext(ThreadComponentsContext);
  const composerEmpty = useAuiState((s) => s.composer.isEmpty);
  const [rawEditId, setRawEditId] = useState<string | null>(null);

  // Messages arriving in a live chat animate in; the batch loaded on a session
  // switch must not. Suppress enter animations across the switch and release
  // shortly after the transcript lands, so later new messages animate again.
  const sessionId = useAuiState(
    (s) => s.threadListItem.remoteId ?? s.threadListItem.id,
  );
  const isLoading = useAuiState((s) => s.thread.isLoading);
  const [suppressEnter, setSuppressEnter] = useState(true);
  const prevSession = useRef(sessionId);
  useEffect(() => {
    if (prevSession.current !== sessionId) {
      prevSession.current = sessionId;
      setSuppressEnter(true);
    }
  }, [sessionId]);
  useEffect(() => {
    if (isLoading || !suppressEnter) return undefined;
    const timer = window.setTimeout(() => setSuppressEnter(false), 300);
    return () => window.clearTimeout(timer);
  }, [isLoading, suppressEnter]);

  return (
    <ThreadPrimitive.Root
      className={cn(
        "aui-root aui-thread-root bg-background @container flex h-full flex-col",
        isEmpty && "justify-center",
        suppressEnter && "aui-suppress-enter",
      )}
      style={{
        ["--thread-max-width" as string]: "44rem",
        ["--composer-bg" as string]:
          "color-mix(in oklab, var(--color-muted) 30%, transparent)",
        ["--composer-radius" as string]: "1rem",
        ["--composer-padding" as string]: "8px",
      }}
    >
      <ThreadPrimitive.Viewport
        turnAnchor="top"
        // ScrollMemoryConsumer owns where a loaded session lands (remembered
        // anchor, or bottom on first open). The framework's scheduled
        // scroll-to-bottom on switch/initialize fired after the restore
        // settled and dragged the view back to the bottom; live-run following
        // is unaffected (turnAnchor="top" holdFollow).
        scrollToBottomOnInitialize={false}
        scrollToBottomOnThreadSwitch={false}
        data-slot="aui_thread-viewport"
        className={cn(
          "relative flex min-h-0 flex-col overflow-x-auto overflow-y-scroll scroll-smooth",
          isEmpty ? "shrink" : "flex-1",
        )}
      >
        {/* The rail lives in the gutter beside the 44rem message column;
            below 50rem of thread width there is no gutter, so hide it. */}
        <ConversationMapAui className="@max-[50rem]:hidden" />
        <RevealMessageConsumer />
        <ScrollMemoryConsumer />
        <MirrorSync />
        <div
          data-slot="aui_thread-column"
          className={cn(
            "mx-auto flex w-full max-w-(--thread-max-width) flex-col px-4 pt-4",
            // Short conversations sit at the bottom, just above the composer;
            // the free space collects above them, not as a void below the last
            // message. min-h-full fills the scroll viewport and shrink-0 keeps
            // flex-shrink from collapsing the column (which would hide the
            // overflow and break scrolling); tall content grows and scrolls.
            isEmpty ? "justify-center" : "min-h-full shrink-0 justify-end",
          )}
        >
          <AuiIf condition={isNewChatView}>
            <Welcome />
          </AuiIf>
          <AuiIf condition={isHistoryLoadingView}>
            <ThreadHistorySkeleton />
          </AuiIf>

          <ThreadLoadEarlier />

          <div
            data-slot="aui_message-group"
            className="mb-14 flex flex-col gap-y-6 empty:hidden"
          >
            <RawEditContext.Provider value={{ rawEditId, setRawEditId }}>
              <ThreadPrimitive.Messages>
                {() => <ThreadMessage />}
              </ThreadPrimitive.Messages>
            </RawEditContext.Provider>
            {CommandProgress ? <CommandProgress /> : null}
          </div>
        </div>
        {/* ScrollToBottom needs the viewport context; keep it inside the
            scrolling element as an overlay anchored to the scrollport's
            bottom edge (the top of the docked footer). */}
        {!isEmpty && (
          <div
            data-slot="aui_thread-scroll-bottom-anchor"
            className="sticky bottom-0 z-20 flex h-0 justify-center"
          >
            <ThreadScrollToBottom />
          </div>
        )}
      </ThreadPrimitive.Viewport>
      <QuoteSelectionToolbar />
      {/* The composer footer lives outside the scroll viewport: its position is
          the ThreadRoot flex layout, never the viewport's scrollTop/scrollHeight,
          so content height changes (reasoning/reasoning-group collapse, tool
          folds, streaming) cannot move it. Empty chats still center Welcome +
          footer as one group through ThreadRoot justify-center. */}
      <div
        data-slot="aui_thread-footer-dock"
        className="relative mx-auto flex w-full max-w-(--thread-max-width) shrink-0 flex-col px-4"
      >
        <div
          data-slot="aui_thread-viewport-footer"
          className={cn(
            "aui-thread-viewport-footer bg-background relative flex w-full flex-col gap-4 overflow-visible pb-4 md:pb-6",
            !isEmpty && "rounded-t-(--composer-radius)",
          )}
        >
          <ThreadFollowupSuggestions />
          <MessageUndoBar />
          <Composer autoFocus={autoFocus} />
          {/* Keep the suggestions slot mounted while typing (invisible, not
              unmounted) so its flex gap stays and the centered column
              does not jump between empty and non-empty composer. */}
          <AuiIf condition={isNewChatView}>
            <div
              data-slot="aui_thread-suggestions-slot"
              className={cn(!composerEmpty && "invisible")}
            >
              <ThreadSuggestions />
            </div>
          </AuiIf>
        </div>
      </div>
    </ThreadPrimitive.Root>
  );
};

const CompactedMessage: FC = () => {
  const { t } = useTranslation();
  return (
    <MessagePrimitive.Root
      data-slot="aui_compacted-message"
      className="fade-in slide-in-from-bottom-1 animate-in px-2 py-2 duration-150 [contain-intrinsic-size:auto_200px] [content-visibility:auto]"
    >
      <div className="border-foreground/10 bg-muted/30 rounded-xl border px-4 py-3">
        <div className="mb-2 flex h-6 items-center justify-between gap-2">
          <p className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium tracking-wide uppercase">
            <Minimize2Icon className="size-3.5" />
            {t("commands.compact.cardTitle")}
          </p>
          <ActionBarPrimitive.Root
            autohide="not-last"
            className="aui-compacted-action-bar text-muted-foreground flex items-center gap-1"
          >
            <ActionBarPrimitive.Copy render={<TooltipIconButton tooltip={t("action.copy")} className="size-6" />}><AuiIf condition={(s) => s.message.isCopied}>
                            <CheckIcon className="animate-in zoom-in-50 fade-in duration-200 ease-out" />
                          </AuiIf><AuiIf condition={(s) => !s.message.isCopied}>
                            <CopyIcon className="animate-in zoom-in-75 fade-in duration-150" />
                          </AuiIf></ActionBarPrimitive.Copy>
            <ActionBarPrimitive.Edit render={<TooltipIconButton tooltip={t("action.edit")} className="size-6" />}><PencilIcon /></ActionBarPrimitive.Edit>
          </ActionBarPrimitive.Root>
        </div>
        <div className="aui-md text-foreground text-sm leading-relaxed">
          <MessagePrimitive.Parts components={{ Text: MarkdownText }} />
        </div>
      </div>
    </MessagePrimitive.Root>
  );
};

const ThreadMessage: FC = () => {
  const { AssistantMessage: AssistantMessageComponent = AssistantMessage } =
    useContext(ThreadComponentsContext);
  const role = useAuiState((s) => s.message.role);
  const messageId = useAuiState((s) => s.message.id);
  const isEditing = useAuiState((s) => s.message.composer.isEditing);
  const isSpoken = useAuiState((s) => s.message.metadata.modality === "voice");
  const compacted = useAuiState(
    (s) => s.message.metadata.custom?.compacted === true,
  );
  const { rawEditId, setRawEditId } = useContext(RawEditContext);

  useEffect(() => {
    if (!isEditing && rawEditId === messageId) setRawEditId(null);
  }, [isEditing, messageId, rawEditId, setRawEditId]);

  if (isEditing) {
    if (role === "user" && !compacted && rawEditId !== messageId)
      return <UserEditMessage />;
    return <EditComposer />;
  }
  if (compacted) return <CompactedMessage />;
  if (isSpoken) return <SpokenMessage />;
  if (role === "user") return <UserMessage />;
  return <AssistantMessageComponent />;
};

type VoiceRunPosition = "single" | "start" | "middle" | "end";

const useVoiceRunPosition = (): VoiceRunPosition =>
  useAuiState((s) => {
    const before =
      s.thread.messages[s.message.index - 1]?.metadata.modality === "voice";
    const after =
      s.thread.messages[s.message.index + 1]?.metadata.modality === "voice";
    if (before) return after ? "middle" : "end";
    return after ? "start" : "single";
  });

const SpokenText: TextMessagePartComponent = ({ text }) => (
  <p className="aui-spoken-message-text m-0">{text}</p>
);

/** User text is plain prose, not markdown: keep the default `pre-line`
 *  layout. */
const UserProse: FC<{ text: string }> = ({ text }) => (
  <p style={{ whiteSpace: "pre-line" }}>{text}</p>
);

const UserText: TextMessagePartComponent = ({ text }) => (
  <UserProse text={text} />
);

const SpokenMessage: FC = () => {
  const { t } = useTranslation();
  const role = useAuiState((s) => s.message.role);
  const position = useVoiceRunPosition();
  const isSpeaking = useAuiState(
    (s) =>
      s.message.role === "assistant" && s.message.status?.type === "running",
  );
  const opensExchange = position === "start" || position === "single";

  return (
    <MessagePrimitive.Root
      data-slot="aui_spoken-message-root"
      data-role={role}
      data-voice-run={position}
      className={cn(
        "aui-spoken-message bg-muted/40 mx-2 px-3 py-1.5 [contain-intrinsic-size:auto_48px] [content-visibility:auto]",
        position === "single" && "rounded-xl py-2",
        position === "start" && "rounded-t-xl pt-2",
        position === "middle" && "-mt-6",
        position === "end" && "-mt-6 rounded-b-xl pb-2",
      )}
    >
      {opensExchange && (
        <div
          data-slot="aui_spoken-exchange-header"
          className="text-muted-foreground mb-1.5 flex items-center gap-1.5 text-xs"
        >
          <PhoneIcon className="size-3" aria-hidden />
          <span>{t("thread.voice")}</span>
        </div>
      )}
      <div
        data-slot="aui_spoken-message-content"
        className="text-foreground flex items-start gap-2 text-sm leading-relaxed"
      >
        <span className="text-muted-foreground mt-1 shrink-0" aria-hidden>
          {role === "user" ? (
            <MicIcon className="size-3.5" />
          ) : (
            <AudioLinesIcon className="size-3.5" />
          )}
        </span>
        <span className="sr-only">
          {role === "user" ? t("thread.youSaid") : t("thread.assistantSaid")}
        </span>
        <div className="min-w-0 flex-1 wrap-break-word">
          <MessagePrimitive.Parts components={{ Text: SpokenText }} />
          {isSpeaking && (
            <span
              data-slot="aui_spoken-message-indicator"
              role="status"
              className="text-muted-foreground ms-1 animate-pulse font-sans"
              aria-label={t("thread.speaking")}
            >
              ●
            </span>
          )}
        </div>
        <SpokenActionBar />
      </div>
    </MessagePrimitive.Root>
  );
};

const SpokenActionBar: FC = () => {
  const { t } = useTranslation();
  return (
    <ActionBarPrimitive.Root
      autohide="always"
      className="aui-spoken-action-bar text-muted-foreground flex shrink-0 gap-1"
    >
      <ActionBarPrimitive.Copy render={<TooltipIconButton tooltip={t("action.copy")} className="size-6" />}><AuiIf condition={(s) => s.message.isCopied}>
                      <CheckIcon className="animate-in zoom-in-50 fade-in duration-200 ease-out" />
                    </AuiIf><AuiIf condition={(s) => !s.message.isCopied}>
                      <CopyIcon className="animate-in zoom-in-75 fade-in duration-150" />
                    </AuiIf></ActionBarPrimitive.Copy>
    </ActionBarPrimitive.Root>
  );
};

const FOCUSABLE_SELECTOR =
  "a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1']):not([disabled])";

const nextFocusable = (start: Element) => {
  for (
    let element = start.nextElementSibling;
    element;
    element = element.nextElementSibling
  ) {
    const target = element.matches(FOCUSABLE_SELECTOR)
      ? element
      : element.querySelector(FOCUSABLE_SELECTOR);
    if (target instanceof HTMLElement) return target;
  }
  return null;
};

const ThreadLoadEarlier: FC = () => {
  const { t } = useTranslation();
  const visible = useAuiState(
    (s) => s.thread.hasEarlier || s.thread.isLoadingEarlier,
  );
  const loading = useAuiState((s) => s.thread.isLoadingEarlier);
  const slotRef = useRef<HTMLDivElement>(null);
  const focusedRef = useRef<Element | null>(null);

  // The last page removes the button; a keyboard user on it continues from the
  // next control in tab order rather than from the document body.
  useLayoutEffect(() => {
    const focused = focusedRef.current;
    const slot = slotRef.current;
    if (visible || !focused || focused.isConnected || !slot) return;
    focusedRef.current = null;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    nextFocusable(slot)?.focus();
  }, [visible]);

  return (
    <div
      ref={slotRef}
      className="contents"
      onFocus={(event) => {
        focusedRef.current = event.target;
      }}
    >
      <span role="status" className="sr-only">
        {loading ? t("thread.loadingEarlier") : ""}
      </span>
      {visible && (
        <ThreadPrimitive.LoadEarlier render={<Button variant="ghost" size="sm" data-slot="aui_thread-load-earlier" className="aui-thread-load-earlier text-muted-foreground mb-6 self-center rounded-full" />}><span
                            className={cn(loading && "shimmer motion-reduce:animate-none")}
                          >
                            {loading ? t("thread.loadingEarlier") : t("thread.loadEarlier")}
                          </span></ThreadPrimitive.LoadEarlier>
      )}
    </div>
  );
};

const ThreadScrollToBottom: FC = () => {
  const { t } = useTranslation();
  const viewport = useThreadViewport((s) => s.element.viewport);
  const store = useThreadViewportStore();
  const [show, setShow] = useState(false);
  // Show only once the person has scrolled more than a screenful away from the
  // bottom — not on the framework's near-bottom threshold, which fires on the
  // reserved breathing room below the last message. A short conversation that
  // fits the viewport never shows it.
  useEffect(() => {
    if (!viewport) return undefined;
    const update = () => {
      setShow(
        isScrollToBottomVisible({
          scrollHeight: viewport.scrollHeight,
          scrollTop: viewport.scrollTop,
          clientHeight: viewport.clientHeight,
        }),
      );
    };
    update();
    viewport.addEventListener("scroll", update, { passive: true });
    // A resize (sidebar toggle, window drag) fires every animation frame;
    // reading the scroll metrics each frame forces a sync layout. Debounce the
    // resize path so the width animation does not force a reflow per frame;
    // scrolling stays immediate.
    let resizeTimer = 0;
    const onResize = () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(update, 120);
    };
    const observer = new ResizeObserver(onResize);
    observer.observe(viewport);
    return () => {
      viewport.removeEventListener("scroll", update);
      window.clearTimeout(resizeTimer);
      observer.disconnect();
    };
  }, [viewport]);
  if (!viewport) return null;
  return (
    <TooltipIconButton
      tooltip={t("action.scrollBottom")}
      variant="outline"
      disabled={!show}
      className="aui-thread-scroll-to-bottom dark:border-border dark:bg-background dark:hover:bg-accent absolute -top-12 z-10 self-center rounded-full p-4 transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] disabled:pointer-events-none disabled:scale-90 disabled:opacity-0 motion-reduce:transition-none"
      onClick={() => store.getState().scrollToBottom({ behavior: "smooth" })}
    >
      <ArrowDownIcon />
    </TooltipIconButton>
  );
};

const ThreadWelcome: FC = () => {
  const { t } = useTranslation();
  return (
    <div
      data-slot="aui_thread-welcome"
      className="aui-thread-welcome-root mb-6 flex flex-col px-2"
    >
      <p className="aui-thread-welcome-message-inner fade-in slide-in-from-bottom-1 animate-in fill-mode-both text-2xl font-medium tracking-tight duration-200">
        {t("thread.welcome")}
      </p>
    </div>
  );
};

const ThreadSuggestions: FC = () => {
  return (
    <div className="aui-thread-welcome-suggestions flex w-full flex-col">
      <ThreadPrimitive.Suggestions>
        {() => <ThreadSuggestionItem />}
      </ThreadPrimitive.Suggestions>
    </div>
  );
};

const ThreadSuggestionItem: FC = () => {
  return (
    <div className="aui-thread-welcome-suggestion-display fade-in slide-in-from-bottom-2 animate-in fill-mode-both duration-200">
      <SuggestionPrimitive.Trigger send render={<button type="button" className="aui-thread-welcome-suggestion group hover:bg-foreground/[0.03] focus-visible:ring-ring/50 flex w-full items-baseline gap-2.5 rounded-md px-2 py-2 text-start text-sm transition-colors outline-none focus-visible:ring-1 motion-reduce:transition-none" />}><span
                      aria-hidden
                      className="text-muted-foreground/60 group-hover:text-foreground font-mono text-xs transition-colors motion-reduce:transition-none"
                    >
                      {">"}
                    </span><span className="min-w-0 flex-1 truncate">
                      <SuggestionPrimitive.Title className="aui-thread-welcome-suggestion-text-1 text-foreground" />{" "}
                      <SuggestionPrimitive.Description className="aui-thread-welcome-suggestion-text-2 text-muted-foreground empty:hidden" />
                    </span></SuggestionPrimitive.Trigger>
    </div>
  );
};

/** "Run now": move the item to the head of the steer lane, then interrupt the
 * session's active run so the queue dispatches this item next. The upstream
 * Steer primitive only moves the lane; the LocalRuntime queue driver has no
 * cancel, so without the app-level interrupt nothing visible happens until
 * the current run settles on its own. */
const QueueRunNow: FC = () => {
  const { t } = useTranslation();
  const aui = useAui();
  const sessionId = useAuiState(
    (s) => s.threadListItem?.remoteId ?? s.threadListItem?.id,
  );
  return (
    <TooltipIconButton
      tooltip={t("queue.runNow")}
      side="top"
      type="button"
      variant="ghost"
      size="icon"
      className="aui-composer-queue-steer size-6 shrink-0"
      aria-label={t("queue.runNow")}
      onClick={() => {
        aui.queueItem.move({ lane: "steer", insertAfter: null });
        interruptSessionRun(sessionId);
      }}
    >
      <ArrowUpIcon className="size-3.5" />
    </TooltipIconButton>
  );
};

/** The native message queue: a send made mid-run waits here until the run
 * settles. "Run now" steers an item to run next; Remove drops it. */
const ComposerQueue: FC = () => {
  const { t } = useTranslation();
  const count = useAuiState((s) => s.composer.queue.length);
  if (count === 0) return null;
  return (
    <div data-slot="aui_composer-queue" className="flex flex-col gap-1.5">
      <span
        data-slot="aui_composer-queue-label"
        className={cn(mono, "text-foreground/40 px-1")}
      >
        {t("queue.label")}
      </span>
      <ul className="flex flex-col gap-1.5">
        <ComposerPrimitive.Queue>
          {({ queueItem }) => (
            <li
              key={queueItem.id}
              data-slot="aui_composer-queue-item"
              className={cn(
                field,
                "animate-in fade-in slide-in-from-bottom-1 flex items-center gap-2 rounded-xl px-3 py-2 duration-200 motion-reduce:animate-none",
              )}
            >
              <QueueItemPrimitive.Text
                data-slot="aui_composer-queue-item-text"
                className="min-w-0 flex-1 truncate text-sm"
              />
              <QueueRunNow />
              <QueueItemPrimitive.Remove
                render={
                  <TooltipIconButton
                    tooltip={t("queue.remove")}
                    side="top"
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="aui-composer-queue-remove size-6 shrink-0"
                    aria-label={t("queue.remove")}
                  />
                }
              >
                <XIcon className="size-3.5" />
              </QueueItemPrimitive.Remove>
            </li>
          )}
        </ComposerPrimitive.Queue>
      </ul>
    </div>
  );
};

const ComposerBody: FC<{
  autoFocus: boolean;
  slash: ComposerCommandController;
}> = ({ autoFocus, slash }) => {
  const { t } = useTranslation();
  // Enter and cmd/ctrl+enter submit; the controller keeps priority: a
  // compaction stops, a command draft runs, a plain mid-run send interrupts.
  // The Lexical Enter plugin mirrors this for the keyboard path.
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    if (slash.interceptSend()) event.preventDefault();
  };
  return (
    <>
      {/* The connection banner sits above the input: a paused or retrying
          run is visible right where the person is waiting. */}
      <ConnectionBanner />
      {/* Pending mid-run sends stack above the input, native queue UI. */}
      <ComposerQueue />
      <ComposerPrimitive.TriggerPopoverRoot>
        <ComposerPrimitive.Root
          onSubmit={onSubmit}
          className="aui-composer-root relative flex w-full flex-col"
        >
          <ComposerPrimitive.AttachmentDropzone render={<div data-slot="aui_composer-shell" className="border-foreground/10 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30 data-[dragging=true]:border-ring flex w-full cursor-text flex-col gap-2 rounded-(--composer-radius) border bg-(--composer-bg) p-(--composer-padding) transition-[border-color,box-shadow] data-[dragging=true]:border-dashed data-[dragging=true]:bg-[color-mix(in_oklab,var(--color-accent)_50%,var(--color-background))]" />}><ComposerQuoteChip /><ComposerAttachments /><LexicalComposerInput
                        submitMode="enter"
                        placeholder={t("thread.placeholder")}
                        aria-label={t("thread.input")}
                        autoFocus={autoFocus}
                        formatter={null}
                        directiveChip={CommandDirectiveChip}
                        data-slot="aui_composer-input"
                        className="aui-composer-input relative max-h-48 min-h-10 w-full"
                      ><ClipboardPlugin /><AttachmentPlugin /><ComposerSubmitPlugin /><SessionFocusPlugin /></LexicalComposerInput><ComposerAction /></ComposerPrimitive.AttachmentDropzone>
          <SlashTrigger />
        </ComposerPrimitive.Root>
      </ComposerPrimitive.TriggerPopoverRoot>
    </>
  );
};

/** Standalone threads still own their controller; the app provides one so the
 * conversation can render the command's progress outside the composer. */
const StandaloneComposer: FC<{ autoFocus: boolean }> = ({ autoFocus }) => {
  const slash = useSlashCommands();
  return (
    <ComposerCommandProvider value={slash}>
      <ComposerBody autoFocus={autoFocus} slash={slash} />
    </ComposerCommandProvider>
  );
};

const Composer: FC<{ autoFocus: boolean }> = ({ autoFocus }) => {
  const slash = useComposerCommandController();
  return slash ? (
    <ComposerBody autoFocus={autoFocus} slash={slash} />
  ) : (
    <StandaloneComposer autoFocus={autoFocus} />
  );
};

const ComposerAction: FC = () => {
  const { t } = useTranslation();
  const { ComposerExtra, ComposerMenuExtra } = useContext(ThreadComponentsContext);
  return (
    <div
      data-slot="aui_composer-action"
      className="aui-composer-action-wrapper relative flex items-center justify-between"
    >
      {ComposerExtra ? (
        <div className="aui-composer-action-start flex items-center gap-1.5">
          <ComposerAddAttachment>
            {ComposerMenuExtra ? <ComposerMenuExtra /> : null}
          </ComposerAddAttachment>
          <ComposerExtra />
        </div>
      ) : (
        <ComposerAddAttachment>
          {ComposerMenuExtra ? <ComposerMenuExtra /> : null}
        </ComposerAddAttachment>
      )}
      <div className="flex items-center gap-1.5">
        <AuiIf condition={(s) => s.thread.capabilities.dictation}>
          <AuiIf condition={(s) => s.composer.dictation == null}>
            <ComposerPrimitive.Dictate render={<TooltipIconButton tooltip={t("action.dictate")} side="bottom" type="button" variant="ghost" size="icon" className="aui-composer-dictate text-muted-foreground hover:text-foreground size-7 rounded-full" aria-label={t("action.dictateStart")} />}><MicIcon className="aui-composer-dictate-icon size-4" /></ComposerPrimitive.Dictate>
          </AuiIf>
          <AuiIf condition={(s) => s.composer.dictation != null}>
            <ComposerPrimitive.StopDictation render={<TooltipIconButton tooltip={t("action.stopDictation")} side="bottom" type="button" variant="ghost" size="icon" className="aui-composer-stop-dictation text-destructive size-7 rounded-full" aria-label={t("action.stopDictationAria")} />}><SquareIcon className="aui-composer-stop-dictation-icon size-3.5 animate-pulse fill-current" /></ComposerPrimitive.StopDictation>
          </AuiIf>
        </AuiIf>
        <ComposerSendStop />
      </div>
    </div>
  );
};

/** The primary composer control, upstream-style: one button in the bottom
 *  action row (right) — send when idle, stop while a run or compaction is going,
 *  resume on a stale run. Queuing mid-run is implicit (Enter sends into the
 *  native queue), so there is no separate queue button. */
/** One-shot send config attached to this composer submission only. The base
 * composer captures runConfig synchronously in send(), so restoring immediately
 * cannot leak to later sends even when the message is queued. */
const sendOnceWithoutHistory = (aui: ReturnType<typeof useAui>) => () => {
  const previous = aui.composer.getState().runConfig ?? {};
  aui.composer.setRunConfig({
    ...previous,
    custom: { ...(previous.custom ?? {}), omitHistory: true },
  });
  try {
    aui.composer.send();
  } finally {
    aui.composer.setRunConfig(previous);
  }
};

const ComposerSendStop: FC = () => {
  const { t } = useTranslation();
  const aui = useAui();
  const commands = useComposerCommandController();
  const compacting = commands?.compacting ?? false;
  const hasCommand = commands?.hasCommand ?? false;
  const sendLabel = hasCommand ? t("action.runCommand") : t("action.send");
  return (
    <div className="aui-composer-send-stop flex items-center">
      {compacting && (
        <TooltipIconButton
          tooltip={t("action.stop")}
          side="bottom"
          type="button"
          variant="default"
          size="icon"
          className="aui-composer-send size-7 rounded-full"
          aria-label={t("action.stop")}
          onClick={() => commands?.stop()}
        >
          <SquareIcon className="aui-composer-send-icon size-3.5 fill-current" />
        </TooltipIconButton>
      )}
      <AuiIf condition={shouldShowComposerResume}>
        <ComposerPrimitive.Resume render={<TooltipIconButton tooltip={t("action.resume")} side="bottom" type="button" variant="default" size="icon" className="aui-composer-resume size-7 rounded-full" aria-label={t("action.resume")} />}><PlayIcon className="aui-composer-resume-icon size-4" /></ComposerPrimitive.Resume>
      </AuiIf>
      <AuiIf
        condition={(s) =>
          !compacting &&
          s.composer.canCancel &&
          (s.thread.voice === undefined || s.composer.submission !== undefined)
        }
      >
        <ComposerPrimitive.Cancel render={<Button type="button" variant="default" size="icon" className="aui-composer-cancel size-7 rounded-full" aria-label={t("action.stop")} />}><SquareIcon className="aui-composer-cancel-icon size-3.5 fill-current" /></ComposerPrimitive.Cancel>
      </AuiIf>
      <AuiIf
        condition={(s) =>
          !compacting &&
          !shouldShowComposerResume(s) &&
          (!s.composer.canCancel ||
            (s.thread.voice !== undefined && s.composer.submission === undefined))
        }
      >
        {hasCommand ? (
          <TooltipIconButton
            tooltip={sendLabel}
            side="bottom"
            type="button"
            variant="default"
            size="icon"
            className="aui-composer-send size-7 rounded-full"
            aria-label={sendLabel}
            onClick={() => commands?.submit()}
          >
            <ArrowUpIcon className="aui-composer-send-icon size-4" />
          </TooltipIconButton>
        ) : (
          <div className="flex items-center gap-0.5">
            <ContextMenuPrimitive.Root>
              <ContextMenuPrimitive.Trigger asChild>
                <span className="inline-flex">
                  <ComposerPrimitive.Send
                    render={<TooltipIconButton tooltip={sendLabel} side="bottom" type="button" variant="default" size="icon" className="aui-composer-send size-7 rounded-full" aria-label={sendLabel} />}
                  ><ArrowUpIcon className="aui-composer-send-icon size-4" /></ComposerPrimitive.Send>
                </span>
              </ContextMenuPrimitive.Trigger>
              <ContextMenuPrimitive.Portal>
                <ContextMenuPrimitive.Content
                  className={cn(
                    floating,
                    "z-50 min-w-48 rounded-xl p-1 shadow-lg",
                  )}
                >
                  <ContextMenuPrimitive.Item
                    className="focus:bg-foreground/[0.06] flex cursor-default items-center rounded-lg px-2.5 py-1.5 text-xs outline-none"
                    onSelect={sendOnceWithoutHistory(aui)}
                    data-slot="aui_composer-send-without-history-context"
                  >
                    {t("composer.sendWithoutHistory")}
                  </ContextMenuPrimitive.Item>
                </ContextMenuPrimitive.Content>
              </ContextMenuPrimitive.Portal>
            </ContextMenuPrimitive.Root>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="size-6 rounded-full text-muted-foreground"
                    aria-label={t("composer.sendOptions")}
                    data-slot="aui_composer-send-options"
                  />
                }
              >
                <ChevronDownIcon className="size-3" />
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="end">
                <DropdownMenuItem
                  onClick={sendOnceWithoutHistory(aui)}
                  data-slot="aui_composer-send-without-history-menu"
                >
                  {t("composer.sendWithoutHistory")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </AuiIf>
    </div>
  );
};

const MessageError: FC = () => {
  const { t } = useTranslation();
  return (
    <MessagePrimitive.Error>
      <ErrorPrimitive.Root className="aui-message-error-root group/error border-destructive bg-destructive/10 text-destructive dark:bg-destructive/5 data-[run-state=in-progress]:border-border data-[run-state=in-progress]:bg-muted/40 data-[run-state=in-progress]:text-muted-foreground mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border p-3 text-sm data-[run-state=stale]:border-amber-500/40 data-[run-state=stale]:bg-amber-500/10 data-[run-state=stale]:text-amber-800 dark:text-red-200 dark:data-[run-state=stale]:bg-amber-500/5 dark:data-[run-state=stale]:text-amber-200">
        <TriangleAlertIcon className="hidden size-4 shrink-0 group-data-[run-state=stale]/error:block" />
        <Loader2Icon className="hidden size-4 shrink-0 animate-spin group-data-[run-state=in-progress]/error:block motion-reduce:animate-none" />
        <ErrorPrimitive.Message className="aui-message-error-message line-clamp-2 min-w-0 flex-1" />
        <ActionBarPrimitive.Resume render={<Button variant="outline" size="sm" className="h-7 gap-1.5 border-amber-500/40 bg-transparent hover:bg-amber-500/15 disabled:hidden dark:border-amber-400/30" />}><PlayIcon className="size-3.5" />Resume
                        </ActionBarPrimitive.Resume>
        <ActionBarPrimitive.RefreshRun render={<Button variant="ghost" size="sm" className="h-7 gap-1.5 disabled:hidden" />}><RefreshCwIcon className="size-3.5" />{t("action.retry")}
                        </ActionBarPrimitive.RefreshRun>
      </ErrorPrimitive.Root>
    </MessagePrimitive.Error>
  );
};

/** Shared styling for the `more` menu so both roles look the same. */
const ACTION_BAR_MORE_CONTENT_CLASS =
  "aui-action-bar-more-content bg-popover text-popover-foreground data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=open]:animate-in data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=closed]:animate-out data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 min-w-[8rem] overflow-hidden rounded-xl border p-1.5";
const ACTION_BAR_MORE_ITEM_CLASS =
  "aui-action-bar-more-item hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm outline-none select-none";

/** Copies the message's editable source — markdown text plus `<katcpt:*>`
 * blocks — so it can be pasted back into an editor or another tool. */
const CopyMessageSourceMenuItem: FC = () => {
  const { t } = useTranslation();
  const aui = useAui();

  const copySource = async () => {
    try {
      await navigator.clipboard.writeText(
        serializeMessageSource(aui.message.getState()),
      );
    } catch (copyError) {
      console.error("[message-source] copy failed", copyError);
    }
  };

  return (
    <ActionBarMorePrimitive.Item
      className={ACTION_BAR_MORE_ITEM_CLASS}
      onSelect={() => void copySource()}
    >
      <CodeXmlIcon className="size-4" />
      {t("action.copyXml")}
    </ActionBarMorePrimitive.Item>
  );
};

/** Deletes the message the action bar belongs to and offers a short Undo. */
const DeleteMessageMenuItem: FC = () => {
  const { t } = useTranslation();
  const aui = useAui();
  const messageId = useAuiState((s) => s.message.id);

  const deleteMessage = async () => {
    const before = aui.thread.export();
    const sessionId = aui.threadListItem.getState().remoteId;
    try {
      await aui.thread.deleteMessage(messageId);
      const after = aui.thread.export();
      publishMessageUndo({ sessionId, messageId, before, after });
    } catch (deleteError) {
      console.error("[message-delete] delete failed", deleteError);
    }
  };

  return (
    <ActionBarMorePrimitive.Item
      className={cn(
        ACTION_BAR_MORE_ITEM_CLASS,
        "text-destructive hover:bg-destructive/10 hover:text-destructive focus:bg-destructive/10 focus:text-destructive",
      )}
      onSelect={() => void deleteMessage()}
    >
      <TrashIcon className="size-4" />
      {t("action.delete")}
    </ActionBarMorePrimitive.Item>
  );
};

/** Copies the root-to-message chain into a new session and switches to it.
 *  Every message type can fork, including command turns and checkpoints. */
const ForkMessageMenuItem: FC = () => {
  const { t } = useTranslation();
  const aui = useAui();
  const messageId = useAuiState((s) => s.message.id);
  const sessionId = useAuiState(
    (s) => s.threadListItem?.remoteId ?? s.threadListItem?.id,
  );

  return (
    <ActionBarMorePrimitive.Item
      className={cn(
        ACTION_BAR_MORE_ITEM_CLASS,
        "data-disabled:pointer-events-none data-disabled:opacity-50",
      )}
      disabled={!sessionId}
      onSelect={() => {
        if (sessionId) void forkSession(aui, sessionId, messageId);
      }}
    >
      <GitForkIcon className="size-4" />
      {t("action.fork")}
    </ActionBarMorePrimitive.Item>
  );
};

/** Reruns the reply for this user message: `startRun({ parentId })` writes a
 *  new assistant branch under the message, so the BranchPicker can switch
 *  between replies exactly as after an edit. Command turns (they resend
 *  through the command controller) and compaction checkpoints (not a user
 *  turn) hide the item; a run in flight or a disabled thread disables it,
 *  mirroring the library's reload predicate. */
const RegenerateFromUserMenuItem: FC = () => {
  const { t } = useTranslation();
  const aui = useAui();
  const messageId = useAuiState((s) => s.message.id);
  const isCommand = useAuiState((s) => commandOf(s.message) !== undefined);
  const isCheckpoint = useAuiState(
    (s) => s.message.metadata.custom?.compacted === true,
  );
  const disabled = useAuiState(
    (s) => s.thread.isRunning || s.thread.isDisabled,
  );

  if (isCommand || isCheckpoint) return null;

  const regenerate = () => {
    // The API types startRun as void; the local core hands back a promise
    // whose rejections must not surface unhandled, as in the edit submit.
    void Promise.resolve(aui.thread.startRun({ parentId: messageId })).catch(
      (cause) => console.error("[regenerate] start run failed", cause),
    );
  };

  return (
    <ActionBarMorePrimitive.Item
      className={cn(
        ACTION_BAR_MORE_ITEM_CLASS,
        "data-disabled:pointer-events-none data-disabled:opacity-50",
      )}
      disabled={disabled}
      onSelect={regenerate}
    >
      <RefreshCwIcon className="size-4" />
      {t("action.regenerate")}
    </ActionBarMorePrimitive.Item>
  );
};

const EditRawXmlMenuItem: FC = () => {
  const { t } = useTranslation();
  const aui = useAui();
  const messageId = useAuiState((s) => s.message.id);
  const { setRawEditId } = useContext(RawEditContext);

  return (
    <ActionBarMorePrimitive.Item
      className={ACTION_BAR_MORE_ITEM_CLASS}
      onSelect={() => {
        setRawEditId(messageId);
        aui.composer.beginEdit();
      }}
    >
      <CodeXmlIcon className="size-4" />
      {t("action.editRawXml")}
    </ActionBarMorePrimitive.Item>
  );
};

/** Read the message aloud through the configured speech endpoint; while it
 * plays (or loads) the same item becomes Stop. Hidden until read-aloud is set
 * up. Shared by the user and assistant More menus. */
const ReadAloudMenuItem: FC = () => {
  const { t } = useTranslation();
  const aui = useAui();
  const messageId = useAuiState((s) => s.message.id);
  const configured = useSyncExternalStore(subscribeUserData, isSpeechConfigured);
  const playing = useSyncExternalStore(subscribeSpeech, getPlayingSpeech);
  if (!configured) return null;
  const isPlaying = playing === messageId;
  const toggle = () => {
    if (isPlaying) {
      stopSpeech();
      return;
    }
    const text = aui.message
      .getState()
      .content.flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n");
    void playSpeech(messageId, text).catch((error) =>
      console.error("[speech] read aloud failed", error),
    );
  };
  return (
    <ActionBarMorePrimitive.Item
      className={ACTION_BAR_MORE_ITEM_CLASS}
      onSelect={toggle}
    >
      {isPlaying ? (
        <SquareIcon className="size-4" />
      ) : (
        <Volume2Icon className="size-4" />
      )}
      {isPlaying ? t("action.stopReadAloud") : t("action.readAloud")}
    </ActionBarMorePrimitive.Item>
  );
};

const AssistantMessage: FC = () => {
  const { t } = useTranslation();
  const {
    Indicator,
    ToolFallback: ToolFallbackComponent = ToolFallback,
    ToolGroup,
    ReasoningGroup,
    TaskGroup: TaskGroupComponent,
  } = useContext(ThreadComponentsContext);
  const groupBy = TaskGroupComponent ? taskAwareGroupBy : messageGroupBy;

  const ACTION_BAR_PT = "pt-1.5";
  // Keep the action bar inside the contained root's paint box, then cancel its reserved space in flow.
  const ACTION_BAR_HEIGHT = `min-h-7.5 ${ACTION_BAR_PT}`;

  return (
    <MessagePrimitive.Root
      data-slot="aui_assistant-message-root"
      data-role="assistant"
      className="fade-in slide-in-from-bottom-1 animate-in relative -mb-7.5 pb-7.5 duration-150 [contain-intrinsic-size:auto_200px] [content-visibility:auto]"
    >
      <div
        data-slot="aui_assistant-message-content"
        className="text-foreground px-2 leading-relaxed wrap-break-word"
      >
        <MessagePrimitive.GroupedParts groupBy={groupBy}>
          {({ part, children }) => {
            switch (part.type) {
              case "group-chainOfThought":
                return <div data-slot="aui_chain-of-thought">{children}</div>;
              case "group-task":
                return TaskGroupComponent ? (
                  <TaskGroupComponent group={part} />
                ) : null;
              case "group-tool":
                if (ToolGroup) {
                  return <ToolGroup group={part}>{children}</ToolGroup>;
                }
                return (
                  <DefaultToolGroup group={part}>{children}</DefaultToolGroup>
                );
              case "group-reasoning": {
                if (ReasoningGroup) {
                  return (
                    <ReasoningGroup group={part}>{children}</ReasoningGroup>
                  );
                }
                const running = part.status.type === "running";
                return (
                  <ReasoningRoot streaming={running}>
                    <ReasoningTrigger
                      active={running}
                      duration={reasoningDuration(part.timing)}
                    />
                    <ReasoningContent aria-busy={running}>
                      <ReasoningText>{children}</ReasoningText>
                    </ReasoningContent>
                  </ReasoningRoot>
                );
              }
              case "text":
                return <MarkdownText />;
              case "reasoning":
                return <Reasoning {...part} />;
              case "tool-call":
                return part.toolUI ?? <ToolFallbackComponent {...part} />;
              case "data":
                return part.dataRendererUI;
              case "file":
                return (
                  <div data-slot="aui_assistant-message-file" className="py-1">
                    <MessageFile {...part} />
                  </div>
                );
              case "image":
                return (
                  <div data-slot="aui_assistant-message-image" className="py-1">
                    <MessageImage {...part} />
                  </div>
                );
              case "indicator":
                return Indicator ? (
                  <Indicator />
                ) : (
                  <span
                    data-slot="aui_assistant-message-indicator"
                    className="animate-pulse font-sans"
                    aria-label={t("thread.working")}
                  >
                    {"●"}
                  </span>
                );
              default:
                return null;
            }
          }}
        </MessagePrimitive.GroupedParts>
        <MessageError />
      </div>

      <div
        data-slot="aui_assistant-message-footer"
        className={cn("ms-2 flex items-center", ACTION_BAR_HEIGHT)}
      >
        <BranchPicker />
        <AssistantActionBar />
      </div>
    </MessagePrimitive.Root>
  );
};

const AssistantActionBar: FC = () => {
  const { t } = useTranslation();
  return (
    <ActionBarPrimitive.Root
      autohide="not-last"
      className="aui-assistant-action-bar-root text-muted-foreground animate-in fade-in col-start-3 row-start-2 -ms-1 flex gap-1 duration-200"
    >
      <ActionBarPrimitive.Copy render={<TooltipIconButton tooltip={t("action.copy")} />}><AuiIf condition={(s) => s.message.isCopied}>
                      <CheckIcon className="animate-in zoom-in-50 fade-in duration-200 ease-out" />
                    </AuiIf><AuiIf condition={(s) => !s.message.isCopied}>
                      <CopyIcon className="animate-in zoom-in-75 fade-in duration-150" />
                    </AuiIf></ActionBarPrimitive.Copy>
      <ActionBarPrimitive.Edit render={<TooltipIconButton tooltip={t("action.edit")} className="aui-assistant-action-edit" />}><PencilIcon /></ActionBarPrimitive.Edit>
      <AuiIf condition={(s) => s.thread.capabilities.feedback}>
        <ActionBarPrimitive.FeedbackPositive render={<TooltipIconButton tooltip={t("action.helpful")} className="data-[submitted=true]:bg-accent data-[submitted=true]:text-accent-foreground" />}><ThumbsUpIcon /></ActionBarPrimitive.FeedbackPositive>
        <ActionBarPrimitive.FeedbackNegative render={<TooltipIconButton tooltip={t("action.notHelpful")} className="data-[submitted=true]:bg-accent data-[submitted=true]:text-accent-foreground" />}><ThumbsDownIcon /></ActionBarPrimitive.FeedbackNegative>
      </AuiIf>
      <ActionBarPrimitive.Reload render={<TooltipIconButton tooltip={t("action.regenerate")} />}><RefreshCwIcon /></ActionBarPrimitive.Reload>
      <ActionBarMorePrimitive.Root>
        <ActionBarMorePrimitive.Trigger render={<TooltipIconButton tooltip={t("action.more")} className="data-[state=open]:bg-accent" />}><MoreHorizontalIcon /></ActionBarMorePrimitive.Trigger>
        <ActionBarMorePrimitive.Content
          side="bottom"
          align="start"
          sideOffset={6}
          className={ACTION_BAR_MORE_CONTENT_CLASS}
        >
          <ForkMessageMenuItem />
          <CopyMessageSourceMenuItem />
          <ReadAloudMenuItem />
          <DeleteMessageMenuItem />
        </ActionBarMorePrimitive.Content>
      </ActionBarMorePrimitive.Root>
    </ActionBarPrimitive.Root>
  );
};

const MessageFile: FileMessagePartComponent = (part) => {
  const image =
    typeof part.mimeType === "string" &&
    typeof part.data === "string" &&
    part.mimeType.toLowerCase().startsWith("image/")
      ? getFileHref(part.data, part.mimeType, part.sourceType)
      : null;
  if (!image) return <File {...part} />;
  return (
    <MessageImage
      type="image"
      image={image}
      status={part.status}
      {...(typeof part.filename === "string" && { filename: part.filename })}
    />
  );
};

const UserFilePart: FileMessagePartComponent = (part) => (
  <div data-slot="aui_user-message-file" className="py-1">
    <MessageFile {...part} />
  </div>
);

const UserImagePart: ImageMessagePartComponent = (part) => (
  <div data-slot="aui_user-message-image" className="py-1">
    <MessageImage {...part} />
  </div>
);

const UserMessage: FC = () => {
  // Select primitives: the command record is rebuilt on each read, and a new
  // object from the selector would look like a changed snapshot forever.
  const commandName = useAuiState((s) => commandOf(s.message)?.name);
  const commandArgs = useAuiState((s) => commandBodyOf(s.message));
  // Image-only and attachment-only turns render no text bubble; their action
  // bar follows the message body, not the bubble's emptiness.
  const showActions = useAuiState((s) => hasUserMessageBody(s.message));
  const hasAttachments = useAuiState(
    (s) => (s.message.attachments?.length ?? 0) > 0,
  );
  const hasContentParts = useAuiState((s) =>
    s.message.content.some(
      (part) => part.type !== "text" || part.text.trim().length > 0,
    ),
  );
  // The bar rides the text bubble's row, not the whole message: the tiles
  // render first (row 1), the bubble after them. A turn with no renderable
  // content keeps the bar on the tiles' row. An implicit grid's `-1` cannot
  // reach the last row, so the row is named explicitly.
  const barRow =
    (commandName !== undefined || hasContentParts) && hasAttachments ? 2 : 1;
  return (
    <MessagePrimitive.Root
      data-slot="aui_user-message-root"
      className="fade-in slide-in-from-bottom-1 animate-in grid auto-rows-auto grid-cols-[minmax(72px,1fr)_auto] content-start gap-y-2 px-2 duration-150 [contain-intrinsic-size:auto_200px] [content-visibility:auto] [&:where(>*)]:col-start-2"
      data-role="user"
    >
      <UserMessageAttachments />

      <div className="aui-user-message-content-wrapper relative col-start-2 flex min-w-0 flex-col gap-1.5">
        <MessageQuoteBlock />
        {commandName !== undefined ? (
          <>
            <div className="flex justify-end">
              <CommandChip name={commandName} />
            </div>
            {commandArgs && (
              <div className="aui-user-message-content peer mt-2 bg-muted text-foreground rounded-(--composer-radius) px-4 py-2 wrap-break-word">
                <UserProse text={commandArgs} />
              </div>
            )}
          </>
        ) : (
          <div className="aui-user-message-content peer bg-muted text-foreground rounded-(--composer-radius) px-4 py-2 wrap-break-word empty:hidden">
            <MessagePrimitive.Parts
              components={{
                File: UserFilePart,
                Image: UserImagePart,
                Text: UserText,
              }}
            />
          </div>
        )}
      </div>

      {/* User actions ride the left of the text bubble's row, aligned to its
          bottom (attachment-only turns: the tiles' row). Sticky keeps them on
          screen while that row spans the viewport: they clamp to the bottom of
          the visible row, a fixed space above the viewport's bottom edge (the
          composer sits below it). */}
      {showActions && (
        <div
          className="aui-user-action-bar-wrapper sticky bottom-4 col-start-1 mb-1.5 justify-self-end self-end pe-2"
          style={{ gridRow: barRow }}
        >
          <UserActionBar />
        </div>
      )}

      <BranchPicker
        data-slot="aui_user-branch-picker"
        className="col-span-full col-start-1 -me-1 justify-end"
      />
    </MessagePrimitive.Root>
  );
};

const UserActionBar: FC = () => {
  const { t } = useTranslation();
  return (
    <ActionBarPrimitive.Root
      autohide="not-last"
      className="aui-user-action-bar-root flex items-center gap-1"
    >
      <ActionBarPrimitive.Copy render={<TooltipIconButton tooltip={t("action.copy")} className="aui-user-action-copy" />}><AuiIf condition={(s) => s.message.isCopied}>
                      <CheckIcon className="animate-in zoom-in-50 fade-in duration-200 ease-out" />
                    </AuiIf><AuiIf condition={(s) => !s.message.isCopied}>
                      <CopyIcon className="animate-in zoom-in-75 fade-in duration-150" />
                    </AuiIf></ActionBarPrimitive.Copy>
      <ActionBarPrimitive.Edit render={<TooltipIconButton tooltip={t("action.edit")} className="aui-user-action-edit" />}><PencilIcon /></ActionBarPrimitive.Edit>
      <ActionBarMorePrimitive.Root>
        <ActionBarMorePrimitive.Trigger render={<TooltipIconButton tooltip={t("action.more")} className="data-[state=open]:bg-accent" />}><MoreHorizontalIcon /></ActionBarMorePrimitive.Trigger>
        <ActionBarMorePrimitive.Content
          side="bottom"
          align="end"
          sideOffset={6}
          className={ACTION_BAR_MORE_CONTENT_CLASS}
        >
          <ForkMessageMenuItem />
          <RegenerateFromUserMenuItem />
          <EditRawXmlMenuItem />
          <ReadAloudMenuItem />
          <DeleteMessageMenuItem />
        </ActionBarMorePrimitive.Content>
      </ActionBarMorePrimitive.Root>
    </ActionBarPrimitive.Root>
  );
};

const EditComposer: FC = () => {
  const { t } = useTranslation();
  const aui = useAui();
  const commands = useComposerCommandController();
  const message = useAuiState((s) => s.message);
  const canSend = useAuiState((s) => s.composer.canSend);
  const [error, setError] = useState<MessageSourceError | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const initializedFor = useRef<string | null>(null);
  const isUser = message.role === "user";
  const isCheckpoint = message.metadata.custom?.compacted === true;
  const command = commandOf(message);
  // A command rerun needs the command controller; without one, only Save.
  const canUpdate = isUser && !isCheckpoint && (!command || commands !== null);

  // The stock edit composer starts from the text parts only. Replace that
  // with the whole message source once, then leave the buffer to the user.
  useLayoutEffect(() => {
    if (initializedFor.current === message.id) return;
    initializedFor.current = message.id;
    aui.composer.setText(serializeMessageSource(message));
  }, [aui, message]);

  const describeError = (error: MessageSourceError) => {
    switch (error.code) {
      case "unclosed-tag":
        return t("editor.error.unclosedTag", {
          line: error.line,
          tag: error.tag,
        });
      case "unexpected-tag":
        return t("editor.error.unexpectedTag", {
          line: error.line,
          tag: error.tag,
        });
      case "unexpected-text":
        return t("editor.error.unexpectedText", { line: error.line });
      case "missing-name":
        return t("editor.error.missingName", { line: error.line });
      case "bad-attribute":
        return t("editor.error.badAttribute", { line: error.line });
      case "wrong-role":
        return t("editor.error.wrongRole", {
          line: error.line,
          tag: error.tag,
        });
      case "invalid-xml":
        return t("editor.error.invalidXml", { line: error.line });
      case "bad-type":
        return t("editor.error.badType", { line: error.line });
      case "bad-value":
        return t("editor.error.badValue", { line: error.line });
      case "bad-field":
        return t("editor.error.badField", {
          line: error.line,
          field: error.field,
        });
      case "missing-field":
        return t("editor.error.missingField", {
          line: error.line,
          type: error.tag,
          field: error.field,
        });
      case "duplicate-key":
        return t("editor.error.duplicateKey", { line: error.line });
      case "duplicate-meta":
        return t("editor.error.duplicateMeta", { line: error.line });
      case "duplicate-id":
        return t("editor.error.duplicateId", { line: error.line });
      case "unknown-attachment":
        return t("editor.error.unknownAttachment", {
          line: error.line,
          id: error.attachmentId,
        });
      case "duplicate-attachment":
        return t("editor.error.duplicateAttachment", {
          line: error.line,
          id: error.attachmentId,
        });
      default:
        return t("editor.error.generic", { line: error.line });
    }
  };

  /** Put the caret on the reported line; the textarea scrolls it into view. */
  const revealLine = (line: number) => {
    const textarea = inputRef.current;
    if (!textarea) return;
    const lines = textarea.value.split("\n");
    const index = Math.min(
      Math.max(line - 1, 0),
      Math.max(lines.length - 1, 0),
    );
    let start = 0;
    for (let i = 0; i < index; i++) start += lines[i].length + 1;
    textarea.focus();
    textarea.setSelectionRange(start, start + (lines[index]?.length ?? 0));
  };

  const submit = (startRun: boolean) => {
    if (!aui.composer.getState().canSend) return;
    const source = aui.composer.getState().text;
    const parsed = parseMessageSource(source, message);
    if (!parsed.ok) {
      setError(parsed.error);
      if (import.meta.env.DEV) console.error("[message-source]", parsed.error);
      requestAnimationFrame(() => revealLine(parsed.error.line));
      return;
    }
    setError(null);
    // Editing forks the branch the run is writing to; stop that run first.
    aui.thread.cancelRun();

    const messages = aui.thread.getState().messages;
    const at = messages.findIndex((item) => item.id === message.id);
    const previousHead = messages.at(-1)?.id;
    const editedCommand = commandOf({
      role: message.role,
      content: parsed.content,
      metadata: { custom: parsed.custom },
    });

    // Updating a command reverts to before its turn was sent, then reruns it:
    // fork off the command, drop its old result and tail, run it again.
    if (startRun && editedCommand && commands) {
      aui.composer.cancel();
      aui.thread.append({
        parentId: message.parentId,
        role: message.role,
        content: parsed.content,
        attachments: parsed.attachments,
        metadata: {
          custom: parsed.custom,
          ...(message.metadata.modality
            ? { modality: message.metadata.modality }
            : {}),
        },
        startRun: false,
      } as CreateAppendMessage);
      commands.resend(editedCommand, previousHead);
      return;
    }

    const tail = startRun || at === -1 ? [] : messages.slice(at + 1);
    const landed = startRun ? null : waitForHeadChange(aui, previousHead);
    aui.composer.cancel();
    aui.thread.append({
      parentId: message.parentId,
      role: message.role,
      content: parsed.content,
      attachments: parsed.attachments,
      metadata: {
        custom: parsed.custom,
        ...(message.metadata.modality
          ? { modality: message.metadata.modality }
          : {}),
      },
      startRun,
    } as CreateAppendMessage);

    if (!landed) return;
    void landed.then(() => copyTail(aui, tail));
  };

  return (
    <MessagePrimitive.Root
      data-slot="aui_edit-composer-wrapper"
      className="flex flex-col px-2"
    >
      <ComposerPrimitive.Root
        onSubmit={(event) => {
          event.preventDefault();
          submit(canUpdate);
        }}
        className={cn(
          "aui-edit-composer-root border-foreground/10 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30 flex w-full max-w-[85%] cursor-text flex-col rounded-(--composer-radius) border bg-(--composer-bg) transition-[border-color,box-shadow]",
          isUser ? "ms-auto" : "me-auto",
        )}
      >
        <ComposerPrimitive.Input
          ref={inputRef}
          submitMode="ctrlEnter"
          autoFocus
          aria-label={t("thread.input")}
          onChange={() => {
            if (error) setError(null);
          }}
          className="aui-edit-composer-input text-foreground min-h-14 max-h-[72vh] w-full resize-none overflow-y-auto bg-transparent px-4 pt-3 pb-1 text-base outline-none"
        />
        {error && (
          <p
            role="alert"
            className="text-destructive mx-2.5 mb-1 flex items-start gap-1.5 text-xs"
          >
            <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
            <span>{describeError(error)}</span>
          </p>
        )}
        <div className="aui-edit-composer-footer mx-2.5 mb-2.5 flex items-center gap-1.5 self-end">
          <ComposerPrimitive.Cancel render={<Button variant="ghost" size="sm" className="h-8 px-3" />}>{t("action.cancel")}
                              </ComposerPrimitive.Cancel>
          <Button
            type="button"
            variant={isUser ? "outline" : "default"}
            size="sm"
            className="h-8 px-3"
            disabled={!canSend}
            onClick={() => submit(false)}
          >
            {t("action.save")}
          </Button>
          {canUpdate && (
            <Button
              type="button"
              size="sm"
              className="h-8 px-3"
              disabled={!canSend}
              onClick={() => submit(true)}
            >
              {t("action.update")}
            </Button>
          )}
        </div>
      </ComposerPrimitive.Root>
    </MessagePrimitive.Root>
  );
};

const BranchPicker: FC<BranchPickerPrimitive.Root.Props> = ({
  className,
  ...rest
}) => {
  const { t } = useTranslation();
  return (
    <BranchPickerPrimitive.Root
      hideWhenSingleBranch
      className={cn(
        "aui-branch-picker-root text-muted-foreground -ms-2 me-2 inline-flex items-center text-xs",
        className,
      )}
      {...rest}
    >
      <BranchPickerPrimitive.Previous render={<TooltipIconButton tooltip={t("action.previous")} />}><ChevronLeftIcon /></BranchPickerPrimitive.Previous>
      <span className="aui-branch-picker-state font-medium">
        <BranchPickerPrimitive.Number /> / <BranchPickerPrimitive.Count />
      </span>
      <BranchPickerPrimitive.Next render={<TooltipIconButton tooltip={t("action.next")} />}><ChevronRightIcon /></BranchPickerPrimitive.Next>
    </BranchPickerPrimitive.Root>
  );
};
