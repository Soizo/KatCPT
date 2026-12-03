import {
  type ChatModelAdapter,
  type ThreadMessage,
  type ToolCallMessagePart,
} from "@assistant-ui/react";
import {
  generateText,
  streamText,
  stepCountIs,
  tool,
  jsonSchema,
  type JSONValue,
  type ModelMessage,
  type ToolCallPart,
  type ToolResultPart,
} from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createAzure } from "@ai-sdk/azure";
import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { parsePartialJsonObject } from "assistant-stream/utils";
import i18n from "./i18n";
import { attachmentsAdapter } from "./attachments";
import { DEFAULT_AGENT_TOOLS } from "./defaults";
import { DEMO_SEARCH_RESULTS, demoModel } from "./demo-provider";
import { modelCapabilities, type ModelCapabilities } from "./model-catalog";
import { searchWeb } from "./opencode";
import { webFetchTool } from "./webfetch-tool";
import {
  getProviderKey,
  readAgents,
  readProviders,
  rememberSessionModel,
  type Provider,
} from "./user-data";

/** The AI SDK content parts we emit; structurally the SDK's own shapes. */
type UserPart =
  | { type: "text"; text: string }
  | { type: "image"; image: string }
  | { type: "file"; data: string; mediaType: string };
type AssistantPart =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | ToolCallPart;

/** Our runtime stores tool errors as { error: string }; the SDK wants text. */
const errorText = (result: unknown): string =>
  typeof result === "object" && result !== null && "error" in result
    ? String((result as { error: unknown }).error)
    : String(result);

/** The conventional continuation preamble for a compacted transcript. The
 * summary is stored as plain data and framed only here, at the model boundary,
 * so the visible card never carries a hardcoded label. */
export const COMPACTION_PREAMBLE =
  "This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.";

/** assistant-ui history → AI SDK messages. Settled tool calls replay with
 * their results so search answers stay in context on later turns. System text
 * is dropped: the SDK rejects system messages in `messages` and takes them as
 * the run's `instructions` instead. */
export const toModelMessages = (
  messages: readonly ThreadMessage[],
): ModelMessage[] =>
  messages.flatMap((message): ModelMessage[] => {
    if (message.role === "system") return [];
    if (message.role === "user") {
      // The composer keeps attachments beside the message text, not inside
      // it; both halves have to reach the model, on the live run and on
      // every replay of the stored history.
      const parts = [
        ...message.content,
        ...message.attachments.flatMap((attachment) => attachment.content),
      ];
      const content = parts.flatMap<UserPart>((part) => {
        if (part.type === "text") return [{ type: "text", text: part.text }];
        if (part.type === "image")
          return [{ type: "image", image: part.image }];
        if (part.type === "file")
          return [{ type: "file", data: part.data, mediaType: part.mimeType }];
        return [];
      });
      if (
        message.metadata?.custom?.compacted === true &&
        content[0]?.type === "text"
      )
        content[0] = {
          type: "text",
          text: `${COMPACTION_PREAMBLE}\n\nSummary:\n${content[0].text}`,
        };
      return content.length ? [{ role: "user", content }] : [];
    }
    if (message.role === "assistant") {
      const content: AssistantPart[] = [];
      const results: ToolResultPart[] = [];
      for (const part of message.content) {
        if (part.type === "text") {
          content.push({ type: "text", text: part.text });
        } else if (part.type === "reasoning") {
          content.push({ type: "reasoning", text: part.text });
        } else if (part.type === "tool-call" && part.result !== undefined) {
          // Unsettled calls (aborted runs) have no result and must be skipped.
          content.push({
            type: "tool-call",
            toolCallId: part.toolCallId,
            toolName: part.toolName,
            // Our parts carry parsed args; the SDK names the field input.
            input: part.args,
          });
          results.push({
            type: "tool-result",
            toolCallId: part.toolCallId,
            toolName: part.toolName,
            output: part.isError
              ? { type: "error-text", value: errorText(part.result) }
              : { type: "json", value: part.result as JSONValue },
          });
        }
      }
      return [
        ...(content.length ? [{ role: "assistant" as const, content }] : []),
        ...(results.length
          ? [{ role: "tool" as const, content: results }]
          : []),
      ];
    }
    return [];
  });

/** One LanguageModel per run, in the provider's own dialect. HTTP goes
 * through Tauri's plugin so CORS never applies; the key is read from the
 * keychain once per process and held in the command layer's cache. */
const modelFor = (
  provider: Provider,
  modelId: string,
  key: string | undefined,
) => {
  const fetch = tauriFetch as typeof globalThis.fetch;
  const baseURL = provider.baseUrl;
  switch (provider.format) {
    case "openai":
      return createOpenAI({
        apiKey: key,
        ...(baseURL ? { baseURL } : {}),
        fetch,
      })(modelId);
    case "anthropic":
      return createAnthropic({
        apiKey: key,
        ...(baseURL ? { baseURL } : {}),
        fetch,
      })(modelId);
    case "google":
      return createGoogleGenerativeAI({
        apiKey: key,
        ...(baseURL ? { baseURL } : {}),
        fetch,
      })(modelId);
    case "azure":
      if (!baseURL)
        throw new Error(i18n.t("runtime.noUrl", { provider: provider.name }));
      return createAzure({ apiKey: key, baseURL, fetch })(modelId);
    case "bedrock":
      // The base-URL field carries the AWS region for this dialect.
      return createAmazonBedrock({
        region: baseURL ?? "us-east-1",
        apiKey: key,
        fetch,
      })(modelId);
    case "demo":
      return demoModel(modelId);
    default:
      if (!baseURL)
        throw new Error(i18n.t("runtime.noUrl", { provider: provider.name }));
      return createOpenAICompatible({
        name: provider.id,
        baseURL,
        apiKey: key,
        fetch,
      })(modelId);
  }
};

/** Effort rides in each dialect's own provider options; dialects without an
 * effort knob ignore the picker's choice. */
const effortOptions = (
  provider: Provider,
  effort: unknown,
): Record<string, Record<string, string | Record<string, string>>> => {
  if (typeof effort !== "string") return {};
  switch (provider.format) {
    case "openai":
      return { openai: { reasoningEffort: effort } };
    case "azure":
      return { azure: { reasoningEffort: effort } };
    case "anthropic":
      return { anthropic: { effort } };
    case "google":
      return { google: { thinkingConfig: { thinkingLevel: effort } } };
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
): Record<string, Record<string, string | Record<string, string>>> => {
  // A known model lists the effort levels it takes; an unknown one has no
  // list, so the picker's choice stays untouched for custom endpoints.
  const allowed =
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

/** Anthropic caches nothing implicitly: a breakpoint on the last message
 * covers everything after the system block, which carries its own. Earlier
 * messages keep their references, so a growing history stays untouched. */
const withCacheBreakpoint = (messages: ModelMessage[]): ModelMessage[] => {
  if (!messages.length) return messages;
  const last = messages[messages.length - 1];
  const existing = last.providerOptions;
  return [
    ...messages.slice(0, -1),
    {
      ...last,
      providerOptions: {
        ...existing,
        anthropic: {
          ...existing?.anthropic,
          cacheControl: { type: "ephemeral" },
        },
      },
    },
  ];
};

/** The picker's registered context, or the stored fallback when the caller
 * has no picker. `modelName` covers contexts that only name the model. */
export type ModelRunConfig = {
  providerId?: string;
  modelId?: string;
  modelName?: string;
  reasoningEffort?: string;
};

/** Resolve the provider, model and key the same way for a chat run and for a
 * background summary. Only a chat run remembers the model on the session. */
const resolveModel = async (
  config: ModelRunConfig | undefined,
  rememberThreadId?: string,
) => {
  const providerId = config?.providerId ?? readProviders()[0]?.id;
  const pickedModelId = config?.modelId ?? config?.modelName;
  // The session reopens on whatever it last ran, Demo included.
  if (rememberThreadId && pickedModelId)
    void rememberSessionModel(rememberThreadId, {
      value: `${providerId}/${pickedModelId}`,
      ...(config?.reasoningEffort
        ? { effort: config.reasoningEffort }
        : undefined),
    });
  const provider = readProviders().find((p) => p.id === providerId);
  if (!provider || !provider.enabled)
    throw new Error(i18n.t("runtime.noProvider", { provider: providerId }));
  const modelId = pickedModelId ?? provider.models.find((m) => m.enabled)?.id;
  if (!modelId)
    throw new Error(i18n.t("runtime.noModel", { provider: provider.name }));
  const capabilities = modelCapabilities(providerId, modelId);
  const key = provider.keyRef
    ? ((await getProviderKey(provider.keyRef)) ?? undefined)
    : undefined;
  return { provider, modelId, key, capabilities };
};

const SUMMARY_SYSTEM = `You write the continuation summary for a compacted chat. The summary replaces the earlier messages in the model's context, so it must stand on its own. Cover, only where relevant: the user's goals and intent, decisions and constraints, work done and files or identifiers touched, errors and how they were resolved, and open questions with the next step. Prefer concrete names, paths, signatures and values over generalities; drop chit-chat and repeated detail. Write in the conversation's language as short structured Markdown.`;

/** One background generation against the session's chosen model. No tools,
 * no persona: the compact command owns the prompt and the output. */
export const summarizeText = async (
  prompt: string,
  config: ModelRunConfig | undefined,
  signal?: AbortSignal,
): Promise<string> => {
  const { provider, modelId, key } = await resolveModel(config);
  const result = await generateText({
    model: modelFor(provider, modelId, key),
    system: SUMMARY_SYSTEM,
    prompt,
    ...(signal ? { abortSignal: signal } : {}),
  });
  return result.text.trim();
};

/** The model history starts at the newest compaction checkpoint. The full
 * transcript stays visible, but older turns are represented by the summary. */
export const messagesSinceCompaction = (
  messages: readonly ThreadMessage[],
): readonly ThreadMessage[] => {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.role === "user" && message.metadata?.custom?.compacted === true)
      return messages.slice(index);
  }
  return messages;
};

/** The run adapter: every provider, Demo included, streams through the AI
 * SDK; Demo is a normal provider that only exists while dev mode is on. */
export const chatModel: ChatModelAdapter = {
  async *run(options) {
    const config = options.context.config as ModelRunConfig | undefined;
    const { provider, modelId, key, capabilities } = await resolveModel(
      config,
      options.unstable_threadId,
    );

    // The active agent's persona leads every run; markdown is plain text
    // to the model, so it rides as-is. The SDK takes it as `instructions`,
    // never as a system message inside the history. Anthropic alone needs an
    // explicit breakpoint there to cache the prefix.
    const agentState = readAgents();
    const agent = agentState.agents.find(
      (a) => a.id === agentState.activeAgentId,
    );
    const system = agent?.systemPrompt?.trim();
    const tools = agent?.tools ?? DEFAULT_AGENT_TOOLS;
    const instructions = system
      ? provider.format === "anthropic"
        ? {
            role: "system" as const,
            content: system,
            providerOptions: {
              anthropic: { cacheControl: { type: "ephemeral" } },
            },
          }
        : system
      : undefined;
    const messages = toModelMessages(messagesSinceCompaction(options.messages));

    const result = streamText({
      model: modelFor(provider, modelId, key),
      ...(instructions ? { instructions } : {}),
      messages:
        provider.format === "anthropic"
          ? withCacheBreakpoint(messages)
          : messages,
      abortSignal: options.abortSignal,
      providerOptions: providerOptionsFor(
        provider,
        config?.reasoningEffort,
        options.unstable_threadId,
        capabilities,
      ),
      // The tool block is fixed per agent and the model's tool capability,
      // never per session: each tool appears only when that agent enables it,
      // so the same agent always caches the same prefix. A model without tool
      // calling, or an agent with both switches off, gets no block at all.
      // Search executes on the managed OpenCode instance and page reads go
      // through Tauri's HTTP plugin; the loop feeds results back until the
      // model answers.
      ...(capabilities.toolCall && (tools.websearch || tools.fetch)
        ? {
            tools: {
              ...(tools.websearch
                ? {
                    web_search: tool({
                      description:
                        "Search the web for current information. Returns sources with title, url and content.",
                      inputSchema: jsonSchema<{ query: string }>({
                        type: "object",
                        properties: {
                          query: {
                            type: "string",
                            description: "The search query",
                          },
                        },
                        required: ["query"],
                      }),
                      execute: async ({ query }) =>
                        provider.format === "demo"
                          ? { results: DEMO_SEARCH_RESULTS }
                          : { results: await searchWeb(query) },
                    }),
                  }
                : {}),
              ...(tools.fetch ? { webfetch: webFetchTool } : {}),
            },
            stopWhen: stepCountIs(6),
          }
        : {}),
    });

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
    for await (const part of result.fullStream) {
      if (options.abortSignal.aborted) return;
      if (part.type === "text-delta") {
        const last = parts[parts.length - 1];
        if (last?.type === "text")
          parts[parts.length - 1] = {
            type: "text",
            text: last.text + part.text,
          };
        else parts.push({ type: "text", text: part.text });
      } else if (part.type === "reasoning-delta") {
        const last = parts[parts.length - 1];
        if (last?.type === "reasoning")
          parts[parts.length - 1] = {
            type: "reasoning",
            text: last.text + part.text,
          };
        else parts.push({ type: "reasoning", text: part.text });
      } else if (part.type === "error")
        throw new Error(`${provider.name}: ${String(part.error)}`);
      else if (part.type === "tool-call") {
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
      } else if (part.type === "tool-result" || part.type === "tool-error") {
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
      } else continue;
      yield { content: snapshot() };
    }
  },
};

/** The attachment adapter gates files by the current model's capabilities,
 * so the composer never offers a model what it cannot read. */
export const runtimeOptions = {
  adapters: {
    attachments: attachmentsAdapter,
  },
};
