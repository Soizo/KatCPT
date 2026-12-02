import {
  type ChatModelAdapter,
  type ChatModelRunOptions,
  type ThreadMessage,
  type ToolCallMessagePart,
} from "@assistant-ui/react";
import {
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
import type { WebSearchResult } from "@/components/assistant-ui/elements/web-search";
import i18n from "./i18n";
import { attachmentsAdapter } from "./attachments";
import { DEMO } from "./defaults";
import { modelCapabilities, type ModelCapabilities } from "./model-catalog";
import { searchWeb } from "./opencode";
import { webFetchTool } from "./webfetch-tool";
import {
  getProviderKey,
  readAgents,
  readProviders,
  rememberSessionModel,
  rememberSessionSearch,
  searchEnabledFor,
  type Provider,
} from "./user-data";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Mock web search for the Demo rotation: the query pill appears, the
 * searching shimmer runs, then sample sources land one by one. Preliminary
 * results keep the call open so each yield replaces the last; the final
 * yield settles it. Real search already runs through the managed OpenCode
 * instance; the Demo keeps sample data. */
async function* demoWebSearch(abortSignal: AbortSignal) {
  const intro = "Let me look that up.";
  const argsText = JSON.stringify({ query: "assistant-ui draft persistence" });
  // Partial-JSON meta marks the args complete, so the pill shows the query
  // while the call is still running instead of a streaming placeholder.
  const args = parsePartialJsonObject(argsText) ?? {};
  const sources: WebSearchResult[] = [
    {
      title: "Persisting composer state across threads",
      domain: "assistant-ui.com",
    },
    { title: "Draft autosave patterns in chat UIs", domain: "patterns.dev" },
    { title: "Streaming tool results into chat", domain: "vercel.com" },
  ];
  const outro =
    "Each source above landed as the search read it. This showcase uses sample data — a real search provider comes later.";
  const call = (result?: { results: WebSearchResult[] }, final = false) => ({
    type: "tool-call" as const,
    toolCallId: "demo-web-search",
    toolName: "web_search",
    args,
    argsText,
    ...(result ? { result, ...(final ? {} : { isPreliminary: true }) } : {}),
  });
  const introPart = { type: "text" as const, text: intro };

  for (let i = 0; i < intro.length; i += 2) {
    if (abortSignal.aborted) return;
    await sleep(10);
    yield { content: [{ type: "text" as const, text: intro.slice(0, i + 2) }] };
  }
  if (abortSignal.aborted) return;
  yield { content: [introPart, call()] };
  await sleep(1200);
  for (let n = 1; n <= sources.length; n++) {
    if (abortSignal.aborted) return;
    yield {
      content: [
        introPart,
        call({ results: sources.slice(0, n) }, n === sources.length),
      ],
    };
    await sleep(400);
  }
  const settled = call({ results: sources }, true);
  for (let i = 0; i < outro.length; i += 2) {
    if (abortSignal.aborted) return;
    await sleep(10);
    yield {
      content: [
        introPart,
        settled,
        { type: "text" as const, text: outro.slice(0, i + 2) },
      ],
    };
  }
}

/** The built-in Demo model: streams a random markdown showcase so a fresh
 * install works without a key and rendering stays testable. */
const demoModel = {
  async *run({ abortSignal, context }: ChatModelRunOptions) {
    const modelName = context.config?.modelName ?? "none";
    const effort = context.config?.reasoningEffort;
    const selection = effort ? `${modelName} (${effort})` : modelName;

    const replies = [
      `## Markdown overview

This reply exercises **bold**, *italic*, ~~strikethrough~~ and \`inline code\`.

### Lists

- Unordered item one
- Unordered item two
  - A nested child

1. First step
2. Second step
3. Third step

> Blockquotes look like this — useful for callouts and asides.

---

That horizontal rule above separates sections. [Links](https://www.assistant-ui.com) render too.`,

      `## Comparison table

| Feature | Status | Notes |
| --- | :---: | --- |
| Headings | ✅ | h1 through h6 |
| Tables | ✅ | with alignment |
| Code blocks | ✅ | copy button included |
| KaTeX | ✅ | inline and display |
| Mermaid | ✅ | diagrams from fences |

> Tables come from remark-gfm, which is enabled by default.

Selected model: ${selection}.`,

      `## Code block

Here is a fenced TypeScript block with a language label and copy button:

\`\`\`ts
type Stream = AsyncGenerator<string>;

async function* tokens(source: Stream): Stream {
  for await (const chunk of source) {
    yield chunk.trim();
  }
}
\`\`\`

Inline mentions like \`tokens()\` stay in monospace with a subtle background.`,

      `## Math rendering

Inline math such as $a^2 + b^2 = c^2$ sits inside the sentence, while display math gets its own centered block:

$$
\\frac{\\partial u}{\\partial t} = \\alpha \\nabla^2 u
$$

Matrices work as well: $\\begin{pmatrix} 1 & 0 \\\\ 0 & 1 \\end{pmatrix}$.`,

      `## Sequence diagram

\`\`\`mermaid
sequenceDiagram
  participant U as User
  participant A as App
  participant M as Model
  U->>A: Send message
  A->>M: Stream request
  M-->>A: Tokens
  A-->>U: Rendered markdown
\`\`\`

The fence above becomes a diagram once it finishes streaming.`,

      `## Task list

- [x] Wire up KaTeX
- [x] Wire up Mermaid
- [ ] Try syntax highlighting
- [ ] Ship it

Nested emphasis also works: ***bold and italic together***, and footnotes are a GFM extra we have not enabled.

Selected model: ${selection}.`,
    ];

    const pick = Math.floor(Math.random() * (replies.length + 1));
    if (pick === replies.length) {
      yield* demoWebSearch(abortSignal);
      return;
    }
    const reply = replies[pick];

    for (let i = 0; i < reply.length; i += 2) {
      if (abortSignal.aborted) return;
      await sleep(10);
      yield {
        content: [{ type: "text" as const, text: reply.slice(0, i + 2) }],
      };
    }
  },
};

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

/** The run adapter: Demo stays local; everything else streams from the
 * configured provider through the AI SDK. */
export const chatModel: ChatModelAdapter = {
  async *run(options) {
    const config = options.context.config as
      | { providerId?: string; modelId?: string; reasoningEffort?: string }
      | undefined;
    const providerId = config?.providerId ?? DEMO.providerId;
    const pickedModelId =
      config?.modelId ??
      (providerId === DEMO.providerId ? DEMO.modelId : undefined);
    // The session reopens on whatever it last ran, Demo included.
    if (options.unstable_threadId && pickedModelId)
      void rememberSessionModel(options.unstable_threadId, {
        value: `${providerId}/${pickedModelId}`,
        ...(config?.reasoningEffort
          ? { effort: config.reasoningEffort }
          : undefined),
      });
    const search = searchEnabledFor(options.unstable_threadId);
    if (options.unstable_threadId)
      void rememberSessionSearch(options.unstable_threadId, search);
    if (providerId === DEMO.providerId) {
      yield* demoModel.run(options);
      return;
    }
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

    // The active agent's persona leads every run; markdown is plain text
    // to the model, so it rides as-is. The SDK takes it as `instructions`,
    // never as a system message inside the history. Anthropic alone needs an
    // explicit breakpoint there to cache the prefix.
    const agentState = readAgents();
    const system = agentState.agents
      .find((a) => a.id === agentState.activeAgentId)
      ?.systemPrompt?.trim();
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
    const messages = toModelMessages(options.messages);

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
      // The tool block depends only on the model's tool capability, never on
      // the session's search toggle, so a given model always caches the same
      // prefix; a model without tool calling gets no block at all. Search
      // executes on the managed OpenCode instance and page reads go through
      // Tauri's HTTP plugin, so every dialect that supports tools gets both;
      // the loop feeds results back until the model answers.
      ...(capabilities.toolCall
        ? {
            tools: {
              web_search: tool({
                description:
                  "Search the web for current information. Returns sources with title, url and content.",
                inputSchema: jsonSchema<{ query: string }>({
                  type: "object",
                  properties: {
                    query: { type: "string", description: "The search query" },
                  },
                  required: ["query"],
                }),
                execute: async ({ query }) => {
                  if (!searchEnabledFor(options.unstable_threadId))
                    return {
                      error:
                        "Web search is disabled for this session. Answer from what you already know.",
                    };
                  return { results: await searchWeb(query) };
                },
              }),
              webfetch: webFetchTool,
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
