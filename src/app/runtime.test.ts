/** Runtime regressions: Demo dispatch, the configuration guards, and history
 * conversion, against a mocked byte-mover. Real streaming needs a live
 * endpoint and stays a manual check. */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type {
  ChatModelRunOptions,
  ChatModelRunResult,
  ThreadMessage,
} from "@assistant-ui/react";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));
// Keep the real SDK, but capture the prompt a run assembles.
vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return { ...actual, streamText: vi.fn(actual.streamText) };
});

import { streamText } from "ai";
import { chatModel, toModelMessages } from "./runtime";
import { initUserData, writeAgents, writeProviders } from "./user-data";

const mockStreamText = vi.mocked(streamText);

const mockInvoke = vi.mocked(invoke);

beforeEach(async () => {
  mockInvoke.mockImplementation(async (cmd: string) => {
    if (cmd === "load_user_data") return null;
    if (cmd === "list_sessions") return [];
    return null;
  });
  await initUserData();
});

const options = (config: Record<string, unknown>): ChatModelRunOptions =>
  ({
    messages: [],
    runConfig: {},
    abortSignal: new AbortController().signal,
    context: { config },
    unstable_getMessage: () => ({}) as never,
  }) as unknown as ChatModelRunOptions;

/** Our adapter always returns a generator; narrow the union for the tests. */
const run = (config: Record<string, unknown>) =>
  chatModel.run(options(config)) as AsyncGenerator<ChatModelRunResult>;

/** Minimal message shape; the conversion only reads role and content. */
const message = (
  role: "assistant" | "user" | "system",
  content: unknown[],
): ThreadMessage =>
  ({
    id: "m",
    role,
    content,
    createdAt: new Date(0),
  }) as unknown as ThreadMessage;

const webSearchCall = (overrides: Record<string, unknown> = {}) => ({
  type: "tool-call",
  toolCallId: "call-1",
  toolName: "web_search",
  args: { query: "katcpt" },
  argsText: '{"query":"katcpt"}',
  ...overrides,
});

describe("chat runtime", () => {
  it("streams the Demo showcase without any provider configured", async () => {
    const gen = run({ providerId: "demo" });
    const first = await gen.next();
    expect(first.done).toBe(false);
    expect(first.value?.content?.[0]?.type).toBe("text");
    await gen.return(undefined);
  });

  it("streams the Demo web search with preliminary results, then settles", async () => {
    // Force the search branch of the rotation (last of replies.length + 1).
    const random = vi.spyOn(Math, "random").mockReturnValue(0.99);
    try {
      const gen = run({ providerId: "demo" });
      const toolCalls = [];
      for await (const update of gen) {
        const call = update.content?.find((p) => p.type === "tool-call");
        if (call) toolCalls.push(call);
      }
      expect(toolCalls.length).toBeGreaterThan(3);
      expect(toolCalls[0].toolName).toBe("web_search");
      expect(toolCalls[0].result).toBeUndefined();
      const preliminary = toolCalls.filter((c) => c.isPreliminary === true);
      expect(preliminary.length).toBe(2);
      const last = toolCalls[toolCalls.length - 1];
      expect(last.isPreliminary).toBeUndefined();
      expect((last.result as { results: unknown[] }).results).toHaveLength(3);
    } finally {
      random.mockRestore();
    }
  });

  it("rejects a run for an unconfigured provider", async () => {
    const gen = run({ providerId: "ghost" });
    await expect(gen.next()).rejects.toThrow("not configured");
  });

  it("requires a base URL for openai-compatible providers", async () => {
    writeProviders([
      {
        id: "local",
        name: "Local",
        format: "openai-compatible",
        enabled: true,
        models: [{ id: "m", enabled: true }],
      },
    ]);
    const gen = run({ providerId: "local", modelId: "m" });
    await expect(gen.next()).rejects.toThrow("base URL");
  });

  it("sends the agent persona as instructions, not a system message", async () => {
    writeAgents({
      agents: [{ id: "kat", name: "Kat", systemPrompt: "Be brief." }],
      activeAgentId: "kat",
    });
    writeProviders([
      {
        id: "local",
        name: "Local",
        format: "openai-compatible",
        baseUrl: "https://example.test/v1",
        enabled: true,
        models: [{ id: "m", enabled: true }],
      },
    ]);
    const prompts: Record<string, unknown>[] = [];
    mockStreamText.mockImplementation(((options: Record<string, unknown>) => {
      prompts.push(options);
      return { fullStream: (async function* () {})() };
    }) as never);
    try {
      await run({ providerId: "local", modelId: "m" }).next();
    } finally {
      const actual = await vi.importActual<typeof import("ai")>("ai");
      mockStreamText.mockImplementation(actual.streamText);
    }
    expect(prompts).toHaveLength(1);
    expect(prompts[0]?.instructions).toBe("Be brief.");
    const messages = prompts[0]?.messages as { role: string }[];
    expect(messages.some((part) => part.role === "system")).toBe(false);
  });
});

describe("model history conversion", () => {
  it("replays a settled tool call with its result", () => {
    const result = { results: [{ title: "Docs", domain: "docs.dev" }] };
    const converted = toModelMessages([
      message("assistant", [
        { type: "text", text: "Found it." },
        webSearchCall({ result }),
      ]),
    ]);
    expect(converted).toEqual([
      {
        role: "assistant",
        content: [
          { type: "text", text: "Found it." },
          {
            type: "tool-call",
            toolCallId: "call-1",
            toolName: "web_search",
            input: { query: "katcpt" },
          },
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "call-1",
            toolName: "web_search",
            output: { type: "json", value: result },
          },
        ],
      },
    ]);
  });

  it("skips an unsettled tool call", () => {
    const converted = toModelMessages([
      message("assistant", [
        { type: "text", text: "Still working." },
        webSearchCall(),
      ]),
    ]);
    expect(converted).toEqual([
      {
        role: "assistant",
        content: [{ type: "text", text: "Still working." }],
      },
    ]);
  });

  it("sends a failed call as an error output", () => {
    const converted = toModelMessages([
      message("assistant", [
        webSearchCall({ result: { error: "provider down" }, isError: true }),
      ]),
    ]);
    expect(converted).toEqual([
      {
        role: "assistant",
        content: [
          {
            type: "tool-call",
            toolCallId: "call-1",
            toolName: "web_search",
            input: { query: "katcpt" },
          },
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "call-1",
            toolName: "web_search",
            output: { type: "error-text", value: "provider down" },
          },
        ],
      },
    ]);
  });

  it("drops a system message the SDK refuses in the history", () => {
    const converted = toModelMessages([
      message("system", [{ type: "text", text: "Be brief." }]),
      message("user", [{ type: "text", text: "Hi" }]),
    ]);
    expect(converted).toEqual([
      { role: "user", content: [{ type: "text", text: "Hi" }] },
    ]);
  });

  it("leaves messages without tool calls unchanged", () => {
    const converted = toModelMessages([
      message("user", [{ type: "text", text: "Hi" }]),
      message("assistant", [
        { type: "reasoning", text: "Thinking" },
        { type: "text", text: "Hello" },
      ]),
    ]);
    expect(converted).toEqual([
      { role: "user", content: [{ type: "text", text: "Hi" }] },
      {
        role: "assistant",
        content: [
          { type: "reasoning", text: "Thinking" },
          { type: "text", text: "Hello" },
        ],
      },
    ]);
  });
});
