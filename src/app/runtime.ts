import {
  type ChatModelAdapter,
  type ThreadMessage,
  type ToolCallMessagePart,
} from "@assistant-ui/react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { streamText, type LanguageModelUsage, type ModelMessage } from "ai";
import { createAiSdkFsTools } from "@better-fs-tools/ai-sdk";
import { parsePartialJsonObject } from "assistant-stream/utils";
import { currentChatAgent } from "./chat-agents";
import {
  compactConversation,
  isCompactionCheckpoint,
  isMainSession,
  repositoryMessages,
  shouldCompact,
} from "./compact";
import {
  beginCommandRun,
  getCommandClient,
  hasActiveCommandRun,
} from "./command-runs";
import i18n from "./i18n";
import { attachmentsAdapter } from "./attachments";
import { DEFAULT_AGENT_CONNECTORS } from "./defaults";
import { errorMessage } from "./error-message";
import {
  modelContextWindow,
  modelName,
  type ModelCapabilities,
} from "./model-catalog";
import {
  modelFor,
  noReasoningOptions,
  providerConnectionProbe,
  providerOptionsKey,
  resolveModel,
  type ModelRunConfig,
  type ProviderOptions,
} from "./model-run";
import { setActivity, waitForOnline } from "./connection";
import { recallTool } from "./recall";
import { createQuestionTool } from "./question";
import { createWebFetchTool } from "./webfetch-tool";
import { condensePage } from "./webfetch";
import { createWebSearchTool } from "./web-search";
import { gitTool, pythonTool } from "./python";
import {
  deleteFileTool,
  fileEditSignature,
  fileReadSignature,
  readBeforeWrite,
} from "./files";
import { workspaceFileSystem, workspaceReadState } from "./workspace-fs";
import { githubTool } from "./github";
import { mailTool } from "./mail";
import { gmailTool } from "./gmail";
import {
  currentProfileId,
  githubConnectRef,
  gmailAccountRefFor,
  mailAccountRefFor,
  readAgents,
  readPrefs,
  readSessionMessages,
  readSessionMeta,
  type Provider,
} from "./user-data";
import {
  readSessionConnectorOverrides,
  readSessionDisabledGroups,
  readSessionToolOverrides,
} from "./session-tools";
import { readPinnedAttachmentIds } from "./pinned-attachments";
import { createMediaTool } from "./media-tool";
import { rasterizeSvgModelMessages } from "./svg-image";
import {
  applyToolsValve,
  applyToolGroupMask,
  effectiveAgentConnectors,
  effectiveTools,
  enabledConnectors,
  hasEnabledTools,
  modelToolNames,
} from "./tool-registry";
import {
  DEFAULT_DELIMITERS,
  joinSystemPrompt,
  localDate,
  resolveAgentPrompts,
  type PromptContext,
} from "./prompt-template";
import { readRunUsage, rememberRunUsage } from "./run-usage";
import {
  compactBudget,
  estimateModelTokens,
  PROMPT_OVERHEAD_TOKENS,
} from "./token-budget";
import {
  contentFilterReason,
  isContentFilterError,
  isTransportDropError,
} from "./run-errors";
import { abortKind, traceRun } from "./run-trace";
import { interruptSessionRun, registerSessionRun } from "./run-control";
import {
  checkpointBlock,
  currentUserTurn,
  messagesSinceCompaction,
  runModelHistory,
  toModelMessages,
  withCacheBreakpoint,
} from "./model-history";

// The background helpers live with their owners; the public API stays here.
export {
  checkpointSummary,
  hasSummaryTemplate,
  isCompactionCheckpoint,
  summarizeFragment,
  summarizeText,
  summaryPrompt,
} from "./compact";
export {
  cleanSessionTitle,
  generateSessionTitle,
  sessionTitleTranscript,
} from "./session-title";
export type { ModelRunConfig } from "./model-run";
export {
  checkpointBlock,
  currentUserTurn,
  messagesSinceCompaction,
  toModelMessages,
};
export { interruptSessionRun };

/** A content-filtered reply restarts once with the provider's own words as a
 * factual context note — never an instruction — so the model knows why the
 * previous attempt stopped and can answer gracefully. */
/** Static signatures: a model that fills optional fields with numeric or
 * boolean strings still passes the package's strict input check. */
const FILE_READ_SIGNATURE = fileReadSignature();
const FILE_EDIT_SIGNATURE = fileEditSignature();

const providerNotice = (reason: string): ModelMessage => ({
  role: "user",
  content: [{ type: "text", text: `Provider notice: ${reason}` }],
});

/** Effort rides in each dialect's own provider options; dialects without an
 * effort knob ignore the picker's choice. */
const effortOptions = (
  provider: Provider,
  effort: unknown,
): ProviderOptions => {
  if (typeof effort !== "string" || effort.length === 0) return {};
  if (effort === "none") return noReasoningOptions(provider);
  switch (provider.format) {
    case "openai":
      return { openai: { reasoningEffort: effort } };
    case "azure":
      return { azure: { reasoningEffort: effort } };
    case "anthropic":
      return { anthropic: { effort } };
    case "google":
      return { google: { thinkingConfig: { thinkingLevel: effort } } };
    case "openai-compatible":
      return {
        [providerOptionsKey(provider.id)]: { reasoningEffort: effort },
      };
    default:
      return {};
  }
};

/** Effort rides in each dialect's own provider options; dialects without an
 * effort knob ignore the picker's choice. Native OpenAI also routes its cache
 * by a per-session key, so the same conversation keeps landing on the same
 * warm prompt prefix; effort and the key share that one options bag. */
const providerOptionsFor = (
  provider: Provider,
  effort: unknown,
  threadId: string | undefined,
  capabilities: ModelCapabilities,
): ProviderOptions => {
  // A known model lists the effort levels it takes; an unknown one has no
  // list, so the picker's choice stays untouched for custom endpoints. No
  // reasoning may be absent from the catalog but is still a real choice.
  const allowed =
    effort === "none" ||
    typeof effort !== "string" ||
    capabilities.efforts === undefined ||
    capabilities.efforts.includes(effort);
  const base = allowed ? effortOptions(provider, effort) : {};
  if (provider.format !== "openai" || !threadId) return base;
  return {
    ...base,
    openai: { ...base.openai, promptCacheKey: threadId },
  };
};

/** A safety ceiling, not a search budget: a model that keeps calling tools
 * stops here instead of running forever, and the run says so rather than
 * ending silently. */
export const MAX_TOOL_STEPS = 40;

/** A pre-output mid-stream transport drop resumes the run a bounded number of
 * times; each resume waits for the connection first, and an abort always ends
 * the wait. HTTP statuses are the AI SDK's retry owner, never this resume. */
const MAX_TRANSIENT_RESUMES = 3;
/** AI SDK idle-stream limits. A provider SSE socket (via plugin-http) can stop
 * sending bytes without closing or erroring: with no chunk timeout the run
 * hangs forever, keeps renewing its session lease, and never settles or saves
 * the message. `chunkMs` covers text, reasoning and tool-input deltas and is
 * cleared when a model step ends, so long tool executions never trip it. */
const STREAM_FIRST_CHUNK_TIMEOUT_MS = 120_000;
const STREAM_CHUNK_TIMEOUT_MS = 60_000;

/** Marker for a stream timeout/abort produced by AI SDK's own timeout signal
 * rather than KatCPT's run abort signal. */
class StreamStallError extends Error {}

const isStreamStallError = (error: unknown): boolean => {
  if (error instanceof StreamStallError) return true;
  if (
    typeof error === "object" &&
    error !== null &&
    (error as { name?: unknown }).name === "TimeoutError"
  )
    return true;
  return /request cancelled|requestcanceled|timeout of \d+ms exceeded/i.test(
    errorMessage(error),
  );
};

/** Coalesce token deltas before assistant-ui re-renders and reparses Markdown.
 * Structural events and the final buffered text still flush immediately. */
const STREAM_COMMIT_MS = 500;

/** One auto-compaction attempt per last assistant message. */
const autoCompactTried = new Map<string, string>();

/** After a chat turn settles, compact that session when its prompt outgrew the
 * working budget. The session need not be displayed: its transcript is read
 * from storage then, and the run still lands through the command registry. */
const maybeAutoCompact = async (
  sessionId: string,
  config: ModelRunConfig | undefined,
): Promise<void> => {
  if (!readPrefs().autoCompact) return;
  const aui = getCommandClient();
  if (!aui || hasActiveCommandRun(sessionId)) return;
  const main = isMainSession(aui, sessionId);
  let messages: readonly ThreadMessage[];
  if (main) {
    const state = aui.thread.getState();
    if (state.isRunning) return;
    messages = state.messages;
  } else {
    const repository = await readSessionMessages(sessionId);
    if (!repository) return;
    messages = repositoryMessages(repository);
  }
  const last = messages.at(-1);
  if (!last || last.role !== "assistant") return;
  if (last.status?.type !== "complete") return;
  if (isCompactionCheckpoint(last)) return;
  if (autoCompactTried.get(sessionId) === last.id) return;
  if (!shouldCompact(messages, "")) return;

  const providerId = config?.providerId;
  const modelId = config?.modelId ?? config?.modelName;
  const window =
    providerId && modelId ? modelContextWindow(providerId, modelId) : undefined;
  const usage = readRunUsage(sessionId);
  const pinned = new Set(readPinnedAttachmentIds(sessionId));
  const tokens =
    usage?.inputTokens ??
    estimateModelTokens(runModelHistory(messages, { pinned })) +
      PROMPT_OVERHEAD_TOKENS;
  if (tokens < compactBudget(window)) return;

  autoCompactTried.set(sessionId, last.id);
  const handle = beginCommandRun(sessionId, "compact");
  if (!handle) return;
  const { controller, settle } = handle;
  const stopped = () =>
    settle({
      name: "compact",
      phase: "notice",
      message: i18n.t("commands.compact.stopped"),
    });
  void compactConversation(aui, sessionId, "", controller.signal)
    .then((result) => {
      if (controller.signal.aborted) {
        stopped();
        return;
      }
      settle(
        result.ok
          ? result.changed
            ? null
            : {
                name: "compact",
                phase: "notice",
                message: i18n.t("commands.compact.nothing"),
              }
          : { name: "compact", phase: "error", message: result.message },
      );
    })
    .catch((error) => {
      if (controller.signal.aborted) {
        stopped();
        return;
      }
      settle({
        name: "compact",
        phase: "error",
        message: errorMessage(error),
      });
    });
};

/** The run adapter: every provider, Demo included, streams through the AI
 * SDK; Demo is a normal provider that only exists while dev mode is on. */
export const chatModel: ChatModelAdapter = {
  async *run(options) {
    const runStartedAt = performance.now();
    const elapsed = () => Math.round(performance.now() - runStartedAt);
    const config = options.context.config as ModelRunConfig | undefined;
    // Resolve the agent before the model: remembering the model may create a
    // session meta, and an extra window's new session must get that window's
    // agent, not the globally last-active one.
    const agentState = readAgents();
    const sessionId = options.unstable_threadId;
    const sessionMeta = sessionId ? readSessionMeta(sessionId) : undefined;
    const omitHistory = options.runConfig.custom?.omitHistory === true;
    const agentId =
      sessionMeta?.agentId ?? currentChatAgent() ?? agentState.activeAgentId;
    const agent = agentState.agents.find((a) => a.id === agentId);
    const system =
      joinSystemPrompt(agent?.systemPrompt, agent?.systemPromptExtra).trim() ||
      undefined;
    const now = new Date();
    // The tool and connector lists feed {{tools}}/{{connects}} and the model
    // feeds {{model}}, so they are settled before the prompts resolve.
    // One-shot omit-history runs never offer history recall.
    const tools = {
      ...applyToolsValve(
        applyToolGroupMask(
          effectiveTools(agent?.tools, readSessionToolOverrides(sessionId)),
          readSessionDisabledGroups(sessionId, agent?.disabledToolGroups),
        ),
        agent?.toolsEnabled !== false,
      ),
      ...(omitHistory ? { recall: false } : {}),
    };
    const connectors = effectiveAgentConnectors(
      agent?.connectors ?? DEFAULT_AGENT_CONNECTORS,
      readSessionConnectorOverrides(sessionId),
    );
    const connectPrefs = readPrefs().connect;
    const connects =
      agent?.connectorsEnabled === false
        ? []
        : enabledConnectors(connectors, connectPrefs);
    const profileId = currentProfileId();
    const mailAccounts = connectPrefs.mail.accounts
      .filter((a) => a.enabled && a.server.trim() && a.username.trim())
      .map((a) => ({
        id: a.id,
        ...(a.name ? { name: a.name } : {}),
        backend: a.backend,
        server: a.server,
        username: a.username,
        reference: a.keyRef || mailAccountRefFor(profileId, a.id),
      }));
    const gmailAccounts = connectPrefs.gmail.accounts
      .filter((a) => a.enabled)
      .map((a) => ({
        id: a.id,
        ...(a.name ? { name: a.name } : {}),
        ...(a.email ? { email: a.email } : {}),
        reference: a.keyRef || gmailAccountRefFor(profileId, a.id),
      }));
    const { provider, modelId, key, capabilities } = await resolveModel(
      config,
      sessionId,
      agentId,
    );
    const promptContext: PromptContext = {
      name: agent?.name ?? "this assistant",
      agentId: agent?.id ?? agentId,
      sessionId,
      today: localDate(now),
      now: now.toISOString(),
      language: readPrefs().language,
      tools: modelToolNames(tools, connects),
      connects,
      model: modelName(provider.id, modelId),
    };
    // Only a reminder the user explicitly set rides on the newest user turn;
    // nothing falls back to a default reminder. Archived `variables` and
    // `legacyPattern` are never read here.
    const reminderSource = agent?.reminder;
    const resolved = resolveAgentPrompts({
      context: promptContext,
      delimiters: agent?.delimiters ?? DEFAULT_DELIMITERS,
      system: system ?? "",
      ...(reminderSource !== undefined ? { reminder: reminderSource } : {}),
    });
    const resolvedSystem = resolved.system.trim();
    const resolvedReminder = resolved.reminder.trim();

    const trace = (event: string, detail: Record<string, unknown> = {}) =>
      traceRun(event, {
        thread: options.unstable_threadId,
        assistant: options.unstable_assistantMessageId,
        agent: agent?.id ?? agentId,
        provider: provider.id,
        model: modelId,
        ...detail,
      });
    trace("start", { messages: options.messages.length });

    // The session's agent (or, before it materializes, this window's agent)
    // leads every run; the global active agent is only the final fallback.
    // Markdown is plain text to the model, so the persona rides as-is. The
    // SDK takes it as `instructions`, never as a system message inside the
    // history. A short reminder on the newest user turn keeps the agent's rules
    // near the newest message. Anthropic alone needs an explicit breakpoint
    // there to cache the prefix.
    const instructions = resolvedSystem
      ? provider.format === "anthropic"
        ? {
            role: "system" as const,
            content: resolvedSystem,
            providerOptions: {
              anthropic: { cacheControl: { type: "ephemeral" } },
            },
          }
        : resolvedSystem
      : undefined;
    const vision =
      capabilities.attachment && capabilities.inputs.includes("image");
    // Pinned pre-checkpoint attachments stay inside the checkpoint block; a
    // one-shot omit-history turn carries only its own current user turn.
    const pinnedAttachments = new Set(
      omitHistory ? [] : readPinnedAttachmentIds(sessionId),
    );
    const messages = await rasterizeSvgModelMessages(
      runModelHistory(options.messages, {
        reminder: resolvedReminder ? resolvedReminder : undefined,
        pinned: pinnedAttachments,
        omitHistory,
      }),
      { images: vision },
    );

    // The run's own abort signal is the union of the runtime's Stop signal
    // and the queue's Run now interrupt. Only this signal reaches the SDK and
    // the checks below; the runtime's signal stays untouched on an interrupt,
    // so the native queue keeps its items and drains the steer head once this
    // run settles. A runtime abort forwards its reason unchanged.
    const runAbort = new AbortController();
    const abortSignal = runAbort.signal;
    const forwardAbort = () => runAbort.abort(options.abortSignal.reason);
    if (options.abortSignal.aborted) forwardAbort();
    else
      options.abortSignal.addEventListener("abort", forwardAbort, {
        once: true,
      });
    const onAbort = () =>
      trace("abort", { kind: abortKind(abortSignal.reason), ms: elapsed() });
    abortSignal.addEventListener("abort", onAbort, { once: true });
    if (abortSignal.aborted) onAbort();
    const unregisterRun = registerSessionRun(sessionId, runAbort);

    // A duplicated window may be looking at the same session. Only one run
    // may append; the second send gets a visible error instead of forking the
    // transcript.
    const runKey = sessionId ? `${agent?.id ?? agentId}:${sessionId}` : "";
    let leaseToken: string | null = null;
    let leaseLabel = "";
    let heartbeatTimer: ReturnType<typeof globalThis.setInterval> | undefined;
    let partCount = 0;
    let settledSuccessfully = false;
    try {
      if (runKey) {
        leaseLabel = getCurrentWebviewWindow().label;
        const token = await invoke<string | null>("claim_session_run", {
          key: runKey,
          label: leaseLabel,
        });
        if (!token) {
          trace("busy", { ms: elapsed() });
          throw new Error(i18n.t("runtime.sessionBusy"));
        }
        leaseToken = token;
        // Keep the lease alive past its TTL while a run (or question tool)
        // waits for a long time. A false reply means another owner took over.
        heartbeatTimer = globalThis.setInterval(() => {
          void invoke<boolean>("heartbeat_session_run", {
            key: runKey,
            label: leaseLabel,
            token,
          })
            .then((ok) => {
              if (ok === false && heartbeatTimer !== undefined) {
                runAbort.abort(new Error("Session run lease lost."));
              }
            })
            .catch(() => {});
        }, 30_000);
      }

      let stoppedAtStepLimit = false;
      // Parts keep their arrival order: a model that writes, searches and then
      // keeps writing must render exactly that way, not with every tool card
      // hoisted above the prose.
      type StreamPart =
        | { type: "text"; text: string }
        | { type: "reasoning"; text: string }
        | ToolCallMessagePart;
      const parts: StreamPart[] = [];
      const toolIndex = new Map<string, number>();
      const snapshot = () =>
        parts.map((part) => (part.type === "tool-call" ? part : { ...part }));
      let lastContentYield = -Infinity;
      let contentPending = false;
      let firstPart = false;
      // The last step's prompt is the size the next turn starts from. The
      // final `finish` part only carries the sum across every tool step, and
      // a long tool loop can multiply that by an order of magnitude.
      let lastStepUsage: LanguageModelUsage | undefined;

      // One graceful continuation per run for a content filter with no tool
      // calls yet: the reply restarts with the provider's reason as context.
      // Only a pure transport drop before any visible output or tool activity
      // waits for the connection and resumes a bounded number of times. Once
      // text, reasoning or a tool call has arrived, replaying from scratch
      // would duplicate tool side effects or discard delivered output, so the
      // partial content stays and the error fails explicitly. HTTP statuses
      // (408, 429, 5xx) belong to the AI SDK's own retry policy. An abort is
      // the user's choice and never resumes.
      let continued = false;
      let continuationReason: string | undefined;
      let resumes = 0;

      const makeStream = async (reason?: string) => {
        const history = reason
          ? [...messages, providerNotice(reason)]
          : messages;
        return streamText({
          model: await modelFor(provider, modelId, key),
          ...(instructions ? { instructions } : {}),
          messages:
            provider.format === "anthropic"
              ? withCacheBreakpoint(history)
              : history,
          // Anthropic caches nothing implicitly; move the tail breakpoint to
          // each tool-loop step's last message instead of leaving it stuck on
          // the initial turn's last message.
          ...(provider.format === "anthropic"
            ? {
                prepareStep: ({
                  messages: stepMessages,
                }: {
                  messages: ModelMessage[];
                }) => ({ messages: withCacheBreakpoint(stepMessages) }),
              }
            : {}),
          abortSignal,
          // HTTP request retries (and Retry-After) belong to the AI SDK alone.
          maxRetries: 2,
          timeout: {
            firstChunkMs: STREAM_FIRST_CHUNK_TIMEOUT_MS,
            chunkMs: STREAM_CHUNK_TIMEOUT_MS,
          },
          providerOptions: providerOptionsFor(
            provider,
            config?.reasoningEffort,
            options.unstable_threadId,
            capabilities,
          ),
          // The tool block is fixed per agent and profile, never per session:
          // each agent tool appears only when that agent enables it, and the
          // profile-level connector appears while it is on and the agent allows
          // it, so the same setup always caches the same prefix. A model without
          // tool calling, or an agent with every switch off and no connector,
          // gets no block at all.
          // Search speaks MCP to Exa directly, page reads go through Tauri's
          // HTTP plugin, Python runs in a worker over the session's workspace,
          // and GitHub runs the user's gh; the loop feeds results back until the
          // model answers.
          ...(capabilities.toolCall &&
          (hasEnabledTools(tools) || connects.length > 0)
            ? {
                tools: {
                  ...(tools.recall
                    ? {
                        recall: recallTool(options.messages),
                      }
                    : {}),
                  ...(tools.websearch
                    ? { web_search: createWebSearchTool(provider) }
                    : {}),
                  ...(tools.fetch
                    ? {
                        webfetch: createWebFetchTool({
                          condense: (page, focus) =>
                            condensePage(page, focus, config, abortSignal),
                        }),
                      }
                    : {}),
                  ...(tools.python
                    ? {
                        python: pythonTool({
                          agent: agent?.id ?? agentId,
                          session: sessionId ?? "",
                        }),
                      }
                    : {}),
                  ...(tools.git
                    ? {
                        git: gitTool({
                          agent: agent?.id ?? agentId,
                          session: sessionId ?? "",
                        }),
                      }
                    : {}),
                  ...(tools.media
                    ? {
                        media: createMediaTool({
                          agent: agent?.id ?? agentId,
                          session: sessionId ?? "",
                          vision,
                        }),
                      }
                    : {}),
                  ...(tools.question ? { question: createQuestionTool() } : {}),
                  ...(tools.filesRead || tools.filesWrite || tools.filesDelete
                    ? (() => {
                        const fs = workspaceFileSystem({
                          agent: agent?.id ?? agentId,
                          session: sessionId ?? "",
                        });
                        const bundle = createAiSdkFsTools({
                          fs,
                          state: workspaceReadState(
                            agent?.id ?? agentId,
                            sessionId ?? "",
                          ),
                          read: {
                            converters: [],
                            signature: FILE_READ_SIGNATURE,
                          },
                          edit: { signature: FILE_EDIT_SIGNATURE },
                        });
                        // Write access ships read too: the read-before-write
                        // guard needs a model-facing read for that file.
                        return {
                          ...(tools.filesRead || tools.filesWrite
                            ? { read: bundle.read }
                            : {}),
                          ...(tools.filesWrite
                            ? {
                                edit: readBeforeWrite(bundle.edit, bundle.read),
                                write: readBeforeWrite(
                                  bundle.write,
                                  bundle.read,
                                ),
                              }
                            : {}),
                          ...(tools.filesDelete
                            ? { delete_file: deleteFileTool(fs) }
                            : {}),
                        };
                      })()
                    : {}),
                  ...(connects.includes("github")
                    ? { github: githubTool(githubConnectRef()) }
                    : {}),
                  ...(connects.includes("mail") && mailAccounts.length > 0
                    ? {
                        mail: mailTool(mailAccounts),
                      }
                    : {}),
                  ...(connects.includes("gmail") && gmailAccounts.length > 0
                    ? { gmail: gmailTool(gmailAccounts) }
                    : {}),
                },
                stopWhen: ({ steps }) => {
                  if (steps.length < MAX_TOOL_STEPS) return false;
                  stoppedAtStepLimit = true;
                  return true;
                },
              }
            : {}),
        });
      };

      // A restarted attempt starts clean: the dropped parts never reach the
      // transcript, and the new attempt's last step is the run's usage.
      const resetAttempt = () => {
        parts.length = 0;
        toolIndex.clear();
        lastContentYield = -Infinity;
        contentPending = false;
        firstPart = false;
        lastStepUsage = undefined;
        stoppedAtStepLimit = false;
      };
      for (;;) {
        // Reset per attempt: output or tool activity in THIS attempt blocks
        // any from-scratch replay of it.
        let attemptHadOutput = false;
        let attemptHadTool = false;
        // `abortSignal` is runAbort.signal, which only fires on user Stop, Run
        // now interrupt or runtime detach — never on AI SDK's internal chunk
        // timeout, so canResume stays false for real user aborts.
        const canResume = (error: unknown, streamTimeout = false): boolean =>
          !abortSignal.aborted &&
          !attemptHadOutput &&
          !attemptHadTool &&
          resumes < MAX_TRANSIENT_RESUMES &&
          (streamTimeout || isTransportDropError(error));

        const result = await makeStream(continuationReason);
        let filtered: string | undefined;
        let dropped: { error: unknown } | undefined;
        try {
          for await (const part of result.fullStream) {
            partCount++;
            if (
              !firstPart &&
              (part.type === "text-delta" ||
                part.type === "reasoning-delta" ||
                part.type === "tool-call" ||
                part.type === "error")
            ) {
              firstPart = true;
              trace("first-part", { part: part.type, ms: elapsed() });
            }
            if (options.abortSignal.aborted) {
              if (contentPending) yield { content: snapshot() };
              return;
            }
            if (part.type === "text-delta") {
              attemptHadOutput = true;
              const last = parts[parts.length - 1];
              if (last?.type === "text")
                parts[parts.length - 1] = {
                  type: "text",
                  text: last.text + part.text,
                };
              else parts.push({ type: "text", text: part.text });
            } else if (part.type === "reasoning-delta") {
              attemptHadOutput = true;
              const last = parts[parts.length - 1];
              if (last?.type === "reasoning")
                parts[parts.length - 1] = {
                  type: "reasoning",
                  text: last.text + part.text,
                };
              else parts.push({ type: "reasoning", text: part.text });
            } else if (part.type === "error") {
              // A filter with no tool calls gets one continuation; a pure
              // pre-output transport drop gets a bounded resume.
              if (
                !continued &&
                !attemptHadTool &&
                isContentFilterError(part.error)
              ) {
                filtered = contentFilterReason(part.error);
                break;
              }
              if (
                !abortSignal.aborted &&
                isStreamStallError(part.error) &&
                canResume(part.error, true)
              ) {
                dropped = { error: part.error };
                break;
              }
              throw new Error(`${provider.name}: ${errorMessage(part.error)}`);
            } else if (part.type === "tool-call") {
              attemptHadOutput = true;
              attemptHadTool = true;
              const known = toolIndex.get(part.toolCallId);
              const call: ToolCallMessagePart = {
                type: "tool-call",
                toolCallId: part.toolCallId,
                toolName: part.toolName,
                // Complete-args meta keeps the query pill readable while running.
                args: parsePartialJsonObject(JSON.stringify(part.input)) ?? {},
                argsText: JSON.stringify(part.input),
              };
              if (known === undefined) {
                toolIndex.set(part.toolCallId, parts.push(call) - 1);
              } else parts[known] = call;
            } else if (
              part.type === "tool-result" ||
              part.type === "tool-error"
            ) {
              attemptHadOutput = true;
              attemptHadTool = true;
              const at = toolIndex.get(part.toolCallId);
              const call = at === undefined ? undefined : parts[at];
              if (at !== undefined && call?.type === "tool-call")
                parts[at] = {
                  ...call,
                  result:
                    part.type === "tool-result"
                      ? part.output
                      : { error: String(part.error) },
                  isError: part.type === "tool-error",
                };
            } else if (part.type === "finish-step") {
              lastStepUsage = part.usage;
              rememberRunUsage(
                options.unstable_threadId,
                part.usage.inputTokens,
                part.usage.outputTokens,
              );
            } else if (part.type === "finish") {
              // Every provider that reports usage emits a finish-step, so this is
              // only a fallback for a stream that skipped it.
              const prompt = lastStepUsage ?? part.totalUsage;
              rememberRunUsage(
                options.unstable_threadId,
                prompt.inputTokens,
                prompt.outputTokens,
              );
              trace("usage", {
                input: prompt.inputTokens,
                output: prompt.outputTokens,
                totalInput: part.totalUsage.inputTokens,
                totalOutput: part.totalUsage.outputTokens,
              });
            } else if (part.type === "abort") {
              // AI SDK chunk timeout aborts its merged signal, not runAbort.
              // Never let an internal timeout finish as a `complete` reply
              // containing only partial reasoning.
              if (abortSignal.aborted) return;
              throw new StreamStallError(
                typeof part.reason === "string" && part.reason
                  ? part.reason
                  : "stream abort",
              );
            } else continue;
            const now = Date.now();
            if (
              (part.type === "text-delta" || part.type === "reasoning-delta") &&
              now - lastContentYield < STREAM_COMMIT_MS
            ) {
              contentPending = true;
              continue;
            }
            lastContentYield = now;
            contentPending = false;
            yield { content: snapshot() };
          }
        } catch (error) {
          // Preserve the last coalesced text before the error/resume path.
          if (contentPending) {
            contentPending = false;
            yield { content: snapshot() };
          }
          // AI SDK chunk timeouts surface as TimeoutError, a provider "abort"
          // part or plugin-http's "Request cancelled" once it aborts the HTTP
          // fetch signal. Guard with runAbort so user Stop is untouched.
          const stalled = !abortSignal.aborted && isStreamStallError(error);
          if (stalled) {
            if (canResume(error, true)) {
              dropped = { error };
            } else {
              throw new Error(
                `${provider.name}: ${i18n.t("runtime.streamStalled")}`,
              );
            }
          } else if (
            !continued &&
            !attemptHadTool &&
            !abortSignal.aborted &&
            isContentFilterError(error)
          )
            filtered = contentFilterReason(error);
          else if (canResume(error)) dropped = { error };
          else throw error;
        }
        if (filtered !== undefined) {
          continued = true;
          continuationReason = filtered;
          resetAttempt();
          trace("content-filter", { reason: filtered, ms: elapsed() });
          continue;
        }
        if (dropped) {
          resumes++;
          resetAttempt();
          trace("connection-resume", {
            attempt: resumes,
            error: errorMessage(dropped.error),
            ms: elapsed(),
          });
          // Wait for the provider's origin to answer again before restarting;
          // the probe loop is bounded, and an abort ends the wait at once.
          setActivity("waiting");
          try {
            await waitForOnline(abortSignal, providerConnectionProbe(provider));
          } catch (error) {
            if (options.abortSignal.aborted) return;
            throw error;
          } finally {
            setActivity("idle");
          }
          continue;
        }
        break;
      }

      if (contentPending) {
        contentPending = false;
        yield { content: snapshot() };
      }
      if (stoppedAtStepLimit && !abortSignal.aborted) {
        parts.push({
          type: "text",
          text: i18n.t("runtime.stepLimit", { count: MAX_TOOL_STEPS }),
        });
        yield { content: snapshot() };
      }
      settledSuccessfully = true;
    } catch (error) {
      trace("error", {
        message: errorMessage(error),
        ms: elapsed(),
      });
      throw error;
    } finally {
      if (heartbeatTimer !== undefined) {
        globalThis.clearInterval(heartbeatTimer);
        heartbeatTimer = undefined;
      }
      options.abortSignal.removeEventListener("abort", forwardAbort);
      abortSignal.removeEventListener("abort", onAbort);
      unregisterRun();
      trace("finish", {
        aborted: abortSignal.aborted,
        parts: partCount,
        ms: elapsed(),
      });
      if (leaseToken !== null)
        await invoke("release_session_run", {
          key: runKey,
          label: leaseLabel,
          token: leaseToken,
        }).catch(() => {});
    }
    if (settledSuccessfully && !abortSignal.aborted && sessionId) {
      const autoConfig: ModelRunConfig = {
        providerId: provider.id,
        modelId,
        ...(config?.reasoningEffort
          ? { reasoningEffort: config.reasoningEffort }
          : {}),
      };
      setTimeout(() => {
        void maybeAutoCompact(sessionId, autoConfig).catch((error) => {
          console.error("auto compact failed", errorMessage(error));
        });
      }, 0);
    }
  },
};

/** The attachment adapter gates files by the current model's capabilities,
 * so the composer never offers a model what it cannot read. The native message
 * queue keeps the composer usable mid-run: a send lands in `composer.queue`
 * (steer by default) instead of being blocked. */
export const runtimeOptions = {
  adapters: {
    attachments: attachmentsAdapter,
  },
  unstable_enableMessageQueue: true,
};
