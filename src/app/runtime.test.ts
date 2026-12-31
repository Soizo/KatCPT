// @vitest-environment happy-dom
/** Runtime regressions: Demo dispatch, the configuration guards, and history
 * conversion, against a mocked byte-mover. Real streaming needs a live
 * endpoint and stays a manual check. */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import type {
  ChatModelRunOptions,
  ChatModelRunResult,
  ThreadMessage,
} from "@assistant-ui/react";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({ label: "main" }),
}));
vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));
// Keep the real SDK, but capture the prompt a run assembles.
vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return { ...actual, streamText: vi.fn(actual.streamText) };
});
// Search and the crawler are provider calls; the runtime tests never make one.
vi.mock("./exa-search", () => ({
  searchWeb: vi.fn(async () => []),
  fetchPageViaExa: vi.fn(async () => {
    throw new Error("exa down");
  }),
}));

import { streamText } from "ai";
import { searchWeb } from "./exa-search";
import {
  chatModel,
  cleanSessionTitle,
  interruptSessionRun,
  MAX_TOOL_STEPS,
  sessionTitleTranscript,
  toModelMessages,
} from "./runtime";
import {
  MAX_REPLAYED_TOOL_RESULT_TEXT_CHARS,
  runModelHistory,
} from "./model-history";
import { setCommandClient } from "./command-runs";
import i18n from "./i18n";
import { registerSessionRun } from "./run-control";
import { DEFAULT_REMINDER, localDate } from "./prompt-template";
import { hydrateAgents } from "./agent-docs";
import { DEFAULT_PREFS } from "./defaults";
import { normalize, type RawUserData } from "./user-data-schema";
import { attachmentsAdapter } from "./attachments";
import { encodeBase64 } from "./workspace";
import { readConnectionStatus } from "./connection";
import { DEMO_SEARCH_RESULTS } from "./demo-provider";
import { DEFAULT_AGENT_TOOLS } from "./defaults";
import { errorMessage } from "./error-message";
import {
  TOOL_DEFINITIONS,
  type AgentTools,
  type ToolId,
} from "./tool-registry";
import { loadCatalog } from "./model-catalog";
import { readRunUsage } from "./run-usage";
import {
  initUserData,
  readAgents,
  readPrefs,
  writeAgents,
  writePrefs,
  writeProviders,
  writeSessionMeta,
} from "./user-data";

const mockStreamText = vi.mocked(streamText);

const mockInvoke = vi.mocked(invoke);
const mockFetch = vi.mocked(tauriFetch);
const mockSearch = vi.mocked(searchWeb);

beforeEach(async () => {
  mockFetch.mockReset();
  mockSearch.mockReset();
  mockSearch.mockResolvedValue([]);
  mockInvoke.mockImplementation(async (cmd: string, args?: unknown) => {
    if (cmd === "model_fetch_url") {
      const url = (args as { url: string }).url;
      const res = await mockFetch(url, {});
      const bytes = new Uint8Array(await res.arrayBuffer());
      return {
        status: res.status,
        url,
        contentType: res.headers.get("content-type") ?? "text/html",
        cfMitigated: res.headers.get("cf-mitigated"),
        dataBase64: encodeBase64(bytes),
      };
    }
    if (cmd === "load_user_data") return null;
    if (cmd === "list_sessions") return [];
    if (cmd === "claim_session_run") return "lease-token";
    if (cmd === "heartbeat_session_run") return true;
    return null;
  });
  await initUserData();
});

const options = (
  config: Record<string, unknown>,
  extra: {
    messages?: ThreadMessage[];
    threadId?: string;
    runConfig?: ChatModelRunOptions["runConfig"];
  } = {},
): ChatModelRunOptions =>
  ({
    messages: extra.messages ?? [],
    runConfig: extra.runConfig ?? {},
    abortSignal: new AbortController().signal,
    context: { config },
    unstable_threadId: extra.threadId,
    unstable_getMessage: () => ({}) as never,
  }) as unknown as ChatModelRunOptions;

/** Our adapter always returns a generator; narrow the union for the tests. */
const run = (
  config: Record<string, unknown>,
  extra?: {
    messages?: ThreadMessage[];
    threadId?: string;
    runConfig?: ChatModelRunOptions["runConfig"];
  },
) =>
  chatModel.run(options(config, extra)) as AsyncGenerator<ChatModelRunResult>;

/** Capture the prompt each run assembles, then hand the real SDK back. */
const capturePrompts = async (
  task: () => Promise<unknown>,
): Promise<Record<string, unknown>[]> => {
  const prompts: Record<string, unknown>[] = [];
  mockStreamText.mockImplementation(((options: Record<string, unknown>) => {
    prompts.push(options);
    return { fullStream: (async function* () {})() };
  }) as never);
  try {
    await task();
  } finally {
    const actual = await vi.importActual<typeof import("ai")>("ai");
    mockStreamText.mockImplementation(actual.streamText);
  }
  return prompts;
};

const restoreStreamText = async () => {
  const actual = await vi.importActual<typeof import("ai")>("ai");
  mockStreamText.mockImplementation(actual.streamText);
};

/** Only the serializable tool definition matters: execute is a function, and
 * a schema may carry a local `validate`; only its JSON reaches the provider. */
const stableSchema = (value: unknown): unknown => {
  try {
    return JSON.parse(JSON.stringify(value ?? null));
  } catch {
    return value;
  }
};

const toolDefinitions = (prompt: Record<string, unknown>) => {
  const tools = prompt.tools as Record<
    string,
    { description?: string; inputSchema?: unknown }
  >;
  return Object.fromEntries(
    Object.entries(tools).map(([name, entry]) => [
      name,
      {
        description: entry.description,
        inputSchema: stableSchema(entry.inputSchema),
      },
    ]),
  );
};

const toolNames = (prompt: Record<string, unknown>): string[] =>
  Object.keys(
    (prompt.tools as Record<string, unknown> | undefined) ?? {},
  ).sort();

const toolsWith = (enabled: readonly ToolId[]): AgentTools =>
  Object.fromEntries(
    TOOL_DEFINITIONS.map(({ id }) => [id, enabled.includes(id)]),
  ) as AgentTools;

const localProvider = (id = "local") => ({
  id,
  name: "Local",
  format: "openai-compatible" as const,
  baseUrl: "https://example.test/v1",
  enabled: true,
  models: [{ id: "m", enabled: true }],
});

/** Point the catalog at one synthetic provider; loadCatalog replaces the
 * module state that modelCapabilities reads. */
const loadSyntheticCatalog = async (
  providerId: string,
  models: Record<string, unknown>[],
) => {
  mockInvoke.mockImplementation(async (cmd: string) => {
    if (cmd === "load_user_data") return null;
    if (cmd === "list_sessions") return [];
    if (cmd === "claim_session_run") return "lease-token";
    if (cmd === "heartbeat_session_run") return true;
    if (cmd === "load_model_catalog")
      return JSON.stringify({
        fetchedAt: 1,
        providers: [
          {
            id: providerId,
            name: providerId,
            format: "openai",
            env: [],
            models,
          },
        ],
      });
    return null;
  });
  await loadCatalog();
};

/** Minimal message shape; the conversion reads role, content and the user
 * message's attachments. */
const message = (
  role: "assistant" | "user" | "system",
  content: unknown[],
  attachments: unknown[] = [],
  id = "m",
): ThreadMessage =>
  ({
    id,
    role,
    content,
    attachments,
    createdAt: new Date(0),
  }) as unknown as ThreadMessage;

/** A settled image attachment as the composer hands it to the message. */
const imageAttachment = (image: string) => [
  {
    id: "att-1",
    type: "image",
    name: "cat.png",
    contentType: "image/png",
    status: { type: "complete" },
    content: [{ type: "image", image, filename: "cat.png" }],
  },
];

const webSearchCall = (overrides: Record<string, unknown> = {}) => ({
  type: "tool-call",
  toolCallId: "call-1",
  toolName: "web_search",
  args: { query: "katcpt" },
  argsText: '{"query":"katcpt"}',
  ...overrides,
});

describe("chat runtime", () => {
  it("routes a demo run through the demo provider", async () => {
    const [prompt] = await capturePrompts(() =>
      run({ providerId: "demo", modelId: "showcase" }).next(),
    );

    expect(prompt.model).toMatchObject({
      provider: "demo",
      modelId: "showcase",
    });
  });

  it("answers the demo web_search without touching the network", async () => {
    const [prompt] = await capturePrompts(() =>
      run({ providerId: "demo", modelId: "showcase" }).next(),
    );
    const tools = prompt.tools as Record<
      string,
      { execute: (input: unknown, options: never) => Promise<unknown> }
    >;

    const result = await tools.web_search.execute({ query: "x" }, {} as never);
    expect(result).toEqual({ results: DEMO_SEARCH_RESULTS });
    expect(mockFetch).not.toHaveBeenCalled();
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

  it("measures a run by its last step, not the summed usage", async () => {
    writeProviders([localProvider()]);
    const streamed = (async function* () {
      yield { type: "text-delta", text: "done" };
      yield {
        type: "finish-step",
        usage: { inputTokens: 40_000, outputTokens: 100 },
      };
      yield {
        type: "finish-step",
        usage: { inputTokens: 55_000, outputTokens: 200 },
      };
      yield {
        type: "finish",
        totalUsage: { inputTokens: 95_000, outputTokens: 300 },
      };
    })();
    mockStreamText.mockImplementation((() => ({
      fullStream: streamed,
    })) as never);
    try {
      for await (const _ of run(
        { providerId: "local", modelId: "m" },
        { threadId: "usage-last-step" },
      )) {
        void _;
      }
    } finally {
      const actual = await vi.importActual<typeof import("ai")>("ai");
      mockStreamText.mockImplementation(actual.streamText);
    }

    // 95k is the sum across both steps; the next turn starts from 55k.
    expect(readRunUsage("usage-last-step")).toMatchObject({
      inputTokens: 55_000,
      outputTokens: 200,
    });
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

  it("attaches an explicit reminder deterministically to every real user turn", async () => {
    writeAgents({
      agents: [
        {
          id: "kat",
          name: "Kat",
          systemPrompt: "Be brief.",
          reminder: DEFAULT_REMINDER,
        },
      ],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const messages = [
      message("user", [{ type: "text", text: "First" }], [], "u1"),
      message("assistant", [{ type: "text", text: "Reply" }], [], "a1"),
      message("user", [{ type: "text", text: "Second" }], [], "u2"),
    ];
    const [prompt] = await capturePrompts(() =>
      run({ providerId: "local", modelId: "m" }, { messages }).next(),
    );
    const sent = prompt.messages as {
      role: string;
      content: { type: string; text?: string }[];
    }[];
    const turns = sent.filter((entry) => entry.role === "user");
    expect(turns).toHaveLength(2);
    const reminder = {
      type: "text",
      text: DEFAULT_REMINDER.replace("{{name}}", "Kat").replace(
        "{{today}}",
        localDate(),
      ),
    };
    // Reminder on every real user message keeps earlier user turns byte-stable
    // as new turns arrive instead of moving off the previous newest turn.
    expect(turns[0]?.content.at(-1)).toEqual(reminder);
    expect(turns[1]?.content.at(-1)).toEqual(reminder);

    const nextMessages = [
      ...messages,
      message("assistant", [{ type: "text", text: "Second reply" }], [], "a2"),
      message("user", [{ type: "text", text: "Third" }], [], "u3"),
    ];
    const [nextPrompt] = await capturePrompts(() =>
      run(
        { providerId: "local", modelId: "m" },
        { messages: nextMessages },
      ).next(),
    );
    const nextSent = nextPrompt.messages as {
      role: string;
      content: unknown[];
    }[];
    const nextTurns = nextSent.filter((entry) => entry.role === "user");
    expect(nextTurns[0]).toEqual(sent.filter((e) => e.role === "user")[0]);
    expect(nextTurns.at(-1)?.content.at(-1)).toEqual(reminder);
  });

  it("attaches no reminder by default when none is set", async () => {
    writeAgents({
      agents: [{ id: "kat", name: "Kat", systemPrompt: "Be brief." }],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const [prompt] = await capturePrompts(() =>
      run(
        { providerId: "local", modelId: "m" },
        { messages: [message("user", [{ type: "text", text: "Hi" }])] },
      ).next(),
    );
    const sent = prompt.messages as {
      role: string;
      content: { type: string; text?: string }[];
    }[];
    expect(sent).toEqual([
      { role: "user", content: [{ type: "text", text: "Hi" }] },
    ]);
  });

  it("keeps a custom reminder tag as written", async () => {
    writeAgents({
      agents: [
        {
          id: "kat",
          name: "Kat",
          systemPrompt: "Be brief.",
          reminder: "<my-reminder>\nStay as {{name}}.\n</my-reminder>",
        },
      ],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const [prompt] = await capturePrompts(() =>
      run(
        { providerId: "local", modelId: "m" },
        { messages: [message("user", [{ type: "text", text: "Hi" }])] },
      ).next(),
    );
    const sent = prompt.messages as {
      role: string;
      content: { type: string; text?: string }[];
    }[];
    const anchor = sent.find((entry) => entry.role === "user")?.content.at(-1);
    expect(anchor?.text).toBe("<my-reminder>\nStay as Kat.\n</my-reminder>");
  });

  it("adds no persona anchor when the agent has no prompt", async () => {
    writeAgents({
      agents: [{ id: "kat", name: "Kat" }],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const [prompt] = await capturePrompts(() =>
      run(
        { providerId: "local", modelId: "m" },
        { messages: [message("user", [{ type: "text", text: "Hi" }])] },
      ).next(),
    );
    const sent = prompt.messages as {
      role: string;
      content: { type: string; text?: string }[];
    }[];
    expect(sent[0]?.content).toEqual([{ type: "text", text: "Hi" }]);
  });

  it("resolves template variables in the persona and reminder", async () => {
    writeAgents({
      agents: [
        {
          id: "kat",
          name: "Kat",
          systemPrompt: "You are {name}. Today is {today}.",
          reminder: "Stay as {name}.",
          delimiters: { open: "{", close: "}" },
        },
      ],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const [prompt] = await capturePrompts(() =>
      run(
        { providerId: "local", modelId: "m" },
        { messages: [message("user", [{ type: "text", text: "Hi" }])] },
      ).next(),
    );
    expect(prompt.instructions).toContain("You are Kat.");
    expect(prompt.instructions).toMatch(/Today is \d{4}-\d{2}-\d{2}\./);
    const sent = prompt.messages as {
      role: string;
      content: { type: string; text?: string }[];
    }[];
    const anchor = sent.find((entry) => entry.role === "user")?.content.at(-1);
    expect(anchor?.text).toContain("Stay as Kat.");
  });

  it("appends the persona extra after a blank line, or sends it alone", async () => {
    writeAgents({
      agents: [
        {
          id: "kat",
          name: "Kat",
          systemPrompt: "Be brief.",
          systemPromptExtra: "Answer in verse.",
        },
      ],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const config = { providerId: "local", modelId: "m" };
    const messages = [message("user", [{ type: "text", text: "Hi" }])];
    const [joined] = await capturePrompts(() =>
      run(config, { messages }).next(),
    );
    expect(joined.instructions).toBe("Be brief.\n\nAnswer in verse.");

    writeAgents({
      agents: [
        { id: "kat", name: "Kat", systemPromptExtra: "Answer in verse." },
      ],
      activeAgentId: "kat",
    });
    const [alone] = await capturePrompts(() =>
      run(config, { messages }).next(),
    );
    expect(alone.instructions).toBe("Answer in verse.");
  });

  it("resolves the tool, connector and model variables into the persona", async () => {
    writeAgents({
      agents: [
        {
          id: "kat",
          name: "Kat",
          systemPrompt:
            "Tools: {{tools}}. Connects: {{connects}}. Model: {{model}}.",
          tools: toolsWith(["websearch"]),
        },
      ],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const config = { providerId: "local", modelId: "m" };
    const messages = [message("user", [{ type: "text", text: "Hi" }])];

    const [off] = await capturePrompts(() => run(config, { messages }).next());
    expect(off.instructions).toBe("Tools: web_search. Connects: . Model: m.");

    writePrefs({
      ...readPrefs(),
      connect: { ...readPrefs().connect, github: { enabled: true } },
    });
    const [on] = await capturePrompts(() => run(config, { messages }).next());
    expect(on.instructions).toBe(
      "Tools: web_search, github. Connects: github. Model: m.",
    );
  });

  it("uses custom placeholder delimiters", async () => {
    writeAgents({
      agents: [
        {
          id: "kat",
          name: "Kat",
          systemPrompt: "Hi [[name]]",
          delimiters: { open: "[[", close: "]]" },
        },
      ],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const [prompt] = await capturePrompts(() =>
      run(
        { providerId: "local", modelId: "m" },
        { messages: [message("user", [{ type: "text", text: "Hi" }])] },
      ).next(),
    );
    expect(prompt.instructions).toBe("Hi Kat");
  });

  it("never executes archived variables scripts or compiles legacyPattern", async () => {
    writeAgents({
      agents: [
        {
          id: "kat",
          name: "Kat",
          systemPrompt: "[[name]] {{name}} {{greeting}}",
          variables:
            'throw new Error("archived script ran"); return { greeting: "Hi" };',
          legacyPattern: "\\[\\[([a-zA-Z_]+)\\]\\]",
        },
      ],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const [prompt] = await capturePrompts(() =>
      run(
        { providerId: "local", modelId: "m" },
        { messages: [message("user", [{ type: "text", text: "Hi" }])] },
      ).next(),
    );
    expect(prompt.instructions).toBe("[[name]] Kat {{greeting}}");
  });

  it("keeps an unknown placeholder literal", async () => {
    writeAgents({
      agents: [{ id: "kat", name: "Kat", systemPrompt: "Hello {{missing}}" }],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const [prompt] = await capturePrompts(() =>
      run(
        { providerId: "local", modelId: "m" },
        { messages: [message("user", [{ type: "text", text: "Hi" }])] },
      ).next(),
    );
    expect(prompt.instructions).toBe("Hello {{missing}}");
  });

  it("lets an empty reminder turn the anchor off", async () => {
    writeAgents({
      agents: [
        { id: "kat", name: "Kat", systemPrompt: "Be brief.", reminder: "" },
      ],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const [prompt] = await capturePrompts(() =>
      run(
        { providerId: "local", modelId: "m" },
        { messages: [message("user", [{ type: "text", text: "Hi" }])] },
      ).next(),
    );
    const sent = prompt.messages as {
      role: string;
      content: { type: string; text?: string }[];
    }[];
    expect(sent[0]?.content).toEqual([{ type: "text", text: "Hi" }]);
  });

  it("keeps the tool block fixed per agent", async () => {
    writeAgents({
      agents: [{ id: "kat", name: "Kat", systemPrompt: "Be brief." }],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const messages = [message("user", [{ type: "text", text: "Hi" }])];
    const config = { providerId: "local", modelId: "m" };
    const [first] = await capturePrompts(() =>
      run(config, { messages, threadId: "one" }).next(),
    );
    const [again] = await capturePrompts(() =>
      run(config, { messages, threadId: "two" }).next(),
    );
    expect(toolDefinitions(first)).toEqual(toolDefinitions(again));
    expect(first.instructions).toEqual(again.instructions);
    expect(first.messages).toEqual(again.messages);
    expect(first.stopWhen).toBeDefined();
    expect(again.stopWhen).toBeDefined();

    writeAgents({
      agents: [
        { id: "kat", name: "Kat", systemPrompt: "Be brief." },
        {
          id: "scholar",
          name: "Scholar",
          systemPrompt: "Be brief.",
          tools: toolsWith(["websearch"]),
        },
      ],
      activeAgentId: "scholar",
    });
    const [other] = await capturePrompts(() =>
      run(config, { messages, threadId: "three" }).next(),
    );
    expect(toolDefinitions(other)).not.toEqual(toolDefinitions(first));
    expect(toolNames(other)).toEqual(["web_search"]);
  });

  it("lets the model set the search count and caps the tool loop", async () => {
    writeAgents({
      agents: [
        {
          id: "kat",
          name: "Kat",
          tools: toolsWith(["websearch"]),
        },
      ],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const [prompt] = await capturePrompts(() =>
      run({ providerId: "local", modelId: "m" }).next(),
    );
    const tools = prompt.tools as Record<
      string,
      { inputSchema?: { jsonSchema?: unknown } }
    >;
    const schema =
      tools.web_search?.inputSchema?.jsonSchema ??
      tools.web_search?.inputSchema;
    expect(schema).toMatchObject({
      properties: {
        query: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 40 },
      },
    });

    const stop = prompt.stopWhen as (arg: { steps: unknown[] }) => boolean;
    expect(
      stop({ steps: Array.from({ length: MAX_TOOL_STEPS - 1 }, () => ({})) }),
    ).toBe(false);
    expect(
      stop({ steps: Array.from({ length: MAX_TOOL_STEPS }, () => ({})) }),
    ).toBe(true);
  });

  it("sends only webfetch when the agent disables web search", async () => {
    writeAgents({
      agents: [
        {
          id: "kat",
          name: "Kat",
          tools: toolsWith(["fetch"]),
        },
      ],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const [prompt] = await capturePrompts(() =>
      run({ providerId: "local", modelId: "m" }).next(),
    );
    expect(toolNames(prompt)).toEqual(["webfetch"]);
    expect(prompt.stopWhen).toBeDefined();
  });

  it("sends only web_search when the agent disables page fetch", async () => {
    writeAgents({
      agents: [
        {
          id: "kat",
          name: "Kat",
          tools: toolsWith(["websearch"]),
        },
      ],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const [prompt] = await capturePrompts(() =>
      run({ providerId: "local", modelId: "m" }).next(),
    );
    expect(toolNames(prompt)).toEqual(["web_search"]);
    expect(prompt.stopWhen).toBeDefined();
  });

  it("sends no tools when the agent disables every switch", async () => {
    writeAgents({
      agents: [
        {
          id: "kat",
          name: "Kat",
          tools: toolsWith([]),
        },
      ],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const [prompt] = await capturePrompts(() =>
      run({ providerId: "local", modelId: "m" }).next(),
    );
    expect(prompt.tools).toBeUndefined();
    expect(prompt.stopWhen).toBeUndefined();
  });

  it("offers the GitHub tool only while the connector is on", async () => {
    writeAgents({
      agents: [
        {
          id: "kat",
          name: "Kat",
          tools: toolsWith([]),
        },
      ],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const config = { providerId: "local", modelId: "m" };

    const [off] = await capturePrompts(() => run(config).next());
    expect(off.tools).toBeUndefined();

    writePrefs({
      ...readPrefs(),
      connect: { ...readPrefs().connect, github: { enabled: true } },
    });
    const [on] = await capturePrompts(() => run(config).next());
    expect(toolNames(on)).toEqual(["github"]);
    expect(on.stopWhen).toBeDefined();

    // The profile connection is not enough: the agent's Connects switch gates
    // the tool too.
    writeAgents({
      agents: [
        {
          id: "kat",
          name: "Kat",
          tools: toolsWith([]),
          connectors: { github: false, mail: true, gmail: true },
        },
      ],
      activeAgentId: "kat",
    });
    const [blocked] = await capturePrompts(() => run(config).next());
    expect(blocked.tools).toBeUndefined();
  });

  it("gates Mail and Gmail tools per Profile and Agent and invokes by reference", async () => {
    writeAgents({
      agents: [
        {
          id: "kat",
          name: "Kat",
          tools: toolsWith([]),
          connectors: { github: false, mail: true, gmail: true },
        },
      ],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    writePrefs({
      ...readPrefs(),
      connect: {
        ...readPrefs().connect,
        mail: {
          accounts: [
            {
              id: "default",
              enabled: true,
              backend: "imap",
              server: "imaps://imap.example.com:993",
              username: "alice@example.com",
            },
            {
              id: "account-2",
              enabled: true,
              name: "Work IMAP",
              backend: "imap",
              server: "imaps://imap.work.test:993",
              username: "work@work.test",
            },
          ],
        },
        gmail: {
          accounts: [
            {
              id: "default",
              enabled: true,
              email: "alice@gmail.test",
            },
            {
              id: "account-2",
              enabled: true,
              name: "Work",
              email: "alice@work.test",
            },
          ],
        },
      },
    });
    const config = { providerId: "local", modelId: "m" };
    const [on] = await capturePrompts(() => run(config).next());
    expect(toolNames(on)).toEqual(["gmail", "mail"]);

    const mounted = on.tools as Record<
      string,
      {
        description?: string;
        execute: (input: unknown, options: unknown) => Promise<unknown>;
      }
    >;
    // Roster lists every enabled mailbox without a "default" hierarchy and
    // instructs simultaneous filtering rather than default-account picking.
    expect(mounted.mail.description).toContain("username=work@work.test");
    expect(mounted.mail.description).not.toContain("default account");
    expect(mounted.gmail.description).toContain("email=alice@work.test");
    expect(mounted.gmail.description).not.toContain("default account");

    // Omitting `account` fans out to every enabled account in parallel (no
    // default mailbox), strips `account` before Rust's strict input parser
    // and returns per-account buckets so filters apply to all mailboxes at once.
    mockInvoke.mockImplementation(async (cmd, args) => {
      const call = args as { reference?: string };
      if (cmd === "mail_cli") {
        return JSON.stringify({
          mailboxes: [
            {
              name:
                call.reference === "connect-default-mail" ? "InboxA" : "InboxB",
            },
          ],
        });
      }
      if (cmd === "gmail_cli") {
        if (call.reference === "connect-default-gmail")
          throw new Error("personal token expired");
        return { threads: [{ id: "work-thread-1" }] };
      }
      return null;
    });

    const allMail = (await mounted.mail.execute(
      { action: "envelope_search", query: "is:unread" },
      {},
    )) as {
      accounts?: {
        account: { id: string };
        data?: { mailboxes?: unknown[] };
      }[];
    };
    const mailCalls = () =>
      mockInvoke.mock.calls.filter(([cmd]) => cmd === "mail_cli");
    const gmailCalls = () =>
      mockInvoke.mock.calls.filter(([cmd]) => cmd === "gmail_cli");
    expect(mailCalls()).toHaveLength(2);
    expect(mockInvoke).toHaveBeenCalledWith("mail_cli", {
      reference: "connect-default-mail",
      connection: {
        backend: "imap",
        server: "imaps://imap.example.com:993",
        username: "alice@example.com",
      },
      input: { action: "envelope_search", query: "is:unread" },
    });
    expect(mockInvoke).toHaveBeenCalledWith("mail_cli", {
      reference: "connect-default-mail-account-2",
      connection: {
        backend: "imap",
        server: "imaps://imap.work.test:993",
        username: "work@work.test",
      },
      input: { action: "envelope_search", query: "is:unread" },
    });
    expect(allMail.accounts?.map((a) => a.account.id)).toEqual([
      "default",
      "account-2",
    ]);
    expect(allMail.accounts?.[1]?.data?.mailboxes).toEqual([
      { name: "InboxB" },
    ]);

    mockInvoke.mockClear();
    const allGmail = (await mounted.gmail.execute(
      { action: "search_threads", query: "is:unread" },
      {},
    )) as {
      accounts?: {
        account: { id: string; email?: string };
        data?: { threads?: { id: string }[] };
        error?: string;
      }[];
    };
    expect(gmailCalls()).toHaveLength(2);
    expect(allGmail.accounts).toHaveLength(2);
    // One mailbox failing never hides the other mailbox's matching threads.
    expect(allGmail.accounts?.[0]).toMatchObject({
      account: { id: "default", email: "alice@gmail.test" },
      error: expect.stringContaining("personal token expired"),
    });
    expect(allGmail.accounts?.[1]).toMatchObject({
      account: { id: "account-2", email: "alice@work.test" },
      data: { threads: [{ id: "work-thread-1" }] },
    });

    // ID-based reads without `account` check every selected mailbox in
    // parallel and surface only the owning mailbox's clean single result.
    mockInvoke.mockImplementation(async (cmd, args) => {
      const call = args as { reference?: string };
      if (cmd === "gmail_cli") {
        if (call.reference === "connect-default-gmail")
          throw new Error("Requested entity was not found.");
        return { messages: [{ id: "m1", threadId: "work-thread-1" }] };
      }
      if (cmd === "mail_cli") {
        if (call.reference === "connect-default-mail")
          throw new Error("Envelope not found");
        return '{"body":"hello"}';
      }
      return null;
    });
    const foundThread = (await mounted.gmail.execute(
      { action: "get_thread", threadId: "work-thread-1" },
      {},
    )) as {
      data?: { messages?: unknown[] };
      account?: { id: string };
      error?: string;
      accounts?: unknown;
    };
    expect(foundThread.account?.id).toBe("account-2");
    expect(foundThread.data?.messages).toHaveLength(1);
    expect(foundThread.error).toBeUndefined();
    expect(foundThread.accounts).toBeUndefined();

    const foundMail = (await mounted.mail.execute(
      { action: "message_read", id: "42" },
      {},
    )) as { output?: string; account?: { id: string }; error?: string };
    expect(foundMail).toEqual({
      output: '{"body":"hello"}',
      account: { id: "account-2", label: "Work IMAP" },
    });

    // When no selected mailbox holds the id, return one aggregated error
    // rather than a mix of per-mailbox not-found errors.
    mockInvoke.mockImplementation(async () => {
      throw new Error("not found");
    });
    const missing = (await mounted.gmail.execute(
      { action: "get_thread", threadId: "missing-id" },
      {},
    )) as { error?: string; data?: unknown; accounts?: unknown };
    expect(missing.error).toContain("alice@gmail.test");
    expect(missing.error).toContain("alice@work.test");
    expect(missing.data).toBeUndefined();
    expect(missing.accounts).toBeUndefined();

    // Selecting specific account(s) (string, array or comma list) narrows the
    // same filter to just that subset and returns the single result directly.
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "gmail_cli" ? { threads: [] } : '{"envelopes":[]}',
    );
    mockInvoke.mockClear();
    await mounted.mail.execute(
      { action: "envelope_list", account: "work@work.test", limit: 5 },
      {},
    );
    expect(mailCalls()).toHaveLength(1);
    expect(mockInvoke).toHaveBeenCalledWith("mail_cli", {
      reference: "connect-default-mail-account-2",
      connection: {
        backend: "imap",
        server: "imaps://imap.work.test:993",
        username: "work@work.test",
      },
      input: { action: "envelope_list", limit: 5 },
    });

    mockInvoke.mockClear();
    await mounted.gmail.execute(
      { action: "search_threads", account: ["Work"], query: "from:bob" },
      {},
    );
    expect(gmailCalls()).toHaveLength(1);
    expect(mockInvoke).toHaveBeenCalledWith("gmail_cli", {
      reference: "connect-default-gmail-account-2",
      input: { action: "search_threads", query: "from:bob" },
    });

    // Unknown account names fail cleanly with the valid choices listed and
    // never silently drop a requested mailbox from a shared filter.
    mockInvoke.mockClear();
    const badAccount = (await mounted.gmail.execute(
      { action: "list_labels", account: ["Work", "nobody@nowhere.test"] },
      {},
    )) as { error?: string };
    expect(badAccount.error).toContain("alice@gmail.test");
    expect(gmailCalls()).toHaveLength(0);
    // Password/OAuth material never crosses into tool arguments from JS.
    expect(JSON.stringify(mockInvoke.mock.calls)).not.toContain("password");

    writeAgents({
      agents: [
        {
          id: "kat",
          name: "Kat",
          tools: toolsWith([]),
          connectors: { github: false, mail: false, gmail: true },
        },
      ],
      activeAgentId: "kat",
    });
    const [mailBlocked] = await capturePrompts(() => run(config).next());
    expect(toolNames(mailBlocked)).toEqual(["gmail"]);
  });

  it("keeps legacy all-on permissions when the agent has no tools setting", async () => {
    // writeAgents runs user-data normalize, whose absent tools block is the
    // legacy format and expands to every legacy switch on.
    writeAgents({
      agents: [{ id: "kat", name: "Kat" }],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const [prompt] = await capturePrompts(() =>
      run({ providerId: "local", modelId: "m" }).next(),
    );
    expect(toolNames(prompt)).toEqual([
      "delete_file",
      "edit",
      "git",
      "media",
      "python",
      "question",
      "read",
      "recall",
      "web_search",
      "webfetch",
      "write",
    ]);
    expect(prompt.stopWhen).toBeDefined();
  });

  it("seeds a fresh install's default agents with the safe tool set", async () => {
    // beforeEach's initUserData seeds from seed() (raw load is null), which
    // carries DEFAULT_AGENT_TOOLS explicitly rather than legacy undefined.
    expect(readAgents().agents[0]?.tools).toEqual(DEFAULT_AGENT_TOOLS);
    writeAgents({
      agents: [
        {
          id: "kat",
          name: "Kat",
          systemPrompt: "Tools: {{tools}}.",
          tools: { ...DEFAULT_AGENT_TOOLS },
        },
      ],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const [prompt] = await capturePrompts(() =>
      run({ providerId: "local", modelId: "m" }).next(),
    );
    expect(toolNames(prompt)).toEqual([
      "media",
      "question",
      "read",
      "recall",
      "web_search",
      "webfetch",
    ]);
    expect(prompt.instructions).toBe(
      "Tools: web_search, webfetch, read, recall, media, question.",
    );
    expect(prompt.stopWhen).toBeDefined();
  });

  it("mounts python, git and each file permission independently", async () => {
    writeProviders([localProvider()]);
    const cases: {
      enabled: ToolId[];
      expected: string[];
      promptTools: string;
    }[] = [
      { enabled: ["python"], expected: ["python"], promptTools: "python" },
      { enabled: ["git"], expected: ["git"], promptTools: "git" },
      { enabled: ["filesRead"], expected: ["read"], promptTools: "read" },
      {
        enabled: ["filesWrite"],
        expected: ["edit", "read", "write"],
        promptTools: "read, write, edit",
      },
      {
        enabled: ["filesDelete"],
        expected: ["delete_file"],
        promptTools: "delete_file",
      },
    ];
    for (const [index, entry] of cases.entries()) {
      writeAgents({
        agents: [
          {
            id: "kat",
            name: "Kat",
            systemPrompt: "Tools: {{tools}}.",
            tools: toolsWith(entry.enabled),
          },
        ],
        activeAgentId: "kat",
      });
      const [prompt] = await capturePrompts(() =>
        run(
          { providerId: "local", modelId: "m" },
          { threadId: `tool-split-${index}` },
        ).next(),
      );
      expect(toolNames(prompt)).toEqual(entry.expected);
      expect(prompt.instructions).toBe(`Tools: ${entry.promptTools}.`);
      expect(prompt.stopWhen).toBeDefined();
    }
  });

  it("prefers V2 session overrides over legacy custom.tools without expanding git", async () => {
    writeAgents({
      agents: [
        {
          id: "kat",
          name: "Kat",
          systemPrompt: "Tools: {{tools}}.",
          tools: toolsWith(["python", "git", "websearch"]),
        },
      ],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const sessionId = "tool-overrides-v2";
    await writeSessionMeta({
      id: sessionId,
      agentId: "kat",
      title: "",
      createdAt: 1,
      custom: {
        tools: { python: false, files: false },
        toolOverridesV2: { python: false },
      },
    });
    const [prompt] = await capturePrompts(() =>
      run(
        { providerId: "local", modelId: "m" },
        { threadId: sessionId },
      ).next(),
    );
    expect(toolNames(prompt)).toEqual(["git", "web_search"]);
    expect(prompt.instructions).toBe("Tools: web_search, git.");
  });

  it("reads a page through webfetch and returns failures as results", async () => {
    writeProviders([localProvider()]);
    const [prompt] = await capturePrompts(() =>
      run({ providerId: "local", modelId: "m" }).next(),
    );
    const tools = prompt.tools as Record<
      string,
      { execute: (input: unknown, options: never) => Promise<unknown> }
    >;

    mockFetch.mockResolvedValueOnce(
      new Response(
        `<html><head><title>Page</title></head><body><article><p>Page body text.</p></article></body></html>`,
        { headers: { "content-type": "text/html" } },
      ),
    );
    const page = await tools.webfetch.execute(
      { url: "https://example.com/page" },
      {} as never,
    );
    expect(page).toMatchObject({ domain: "example.com" });
    expect((page as { markdown?: string }).markdown).toContain("Page body");

    // A permanent failure falls straight back to the crawler; a transient
    // one would wait for the connection first (covered in webfetch.test.ts).
    mockFetch.mockRejectedValueOnce(new Error("direct down"));
    const failed = await tools.webfetch.execute(
      { url: "https://example.com/page" },
      {} as never,
    );
    expect(failed).toEqual({
      error: "Couldn't read the page (direct: direct down; Exa: exa down)",
    });
  });

  it("marks the persona and the last message for anthropic caching", async () => {
    writeAgents({
      agents: [{ id: "kat", name: "Kat", systemPrompt: "Be brief." }],
      activeAgentId: "kat",
    });
    writeProviders([
      {
        id: "anthropic",
        name: "Anthropic",
        format: "anthropic",
        enabled: true,
        models: [{ id: "m", enabled: true }],
      },
    ]);
    const messages = [
      message("user", [{ type: "text", text: "Hi" }]),
      message("assistant", [{ type: "text", text: "Hello" }]),
    ];
    const [prompt] = await capturePrompts(() =>
      run({ providerId: "anthropic", modelId: "m" }, { messages }).next(),
    );
    expect(prompt.instructions).toMatchObject({
      role: "system",
      content: "Be brief.",
    });
    const instructions = prompt.instructions as {
      providerOptions: { anthropic: { cacheControl: unknown } };
    };
    expect(instructions.providerOptions.anthropic.cacheControl).toEqual({
      type: "ephemeral",
    });
    const cached = prompt.messages as {
      providerOptions?: { anthropic?: { cacheControl?: unknown } };
    }[];
    expect(cached).toHaveLength(2);
    expect(cached[1]?.providerOptions?.anthropic?.cacheControl).toEqual({
      type: "ephemeral",
    });
    expect(cached[0]?.providerOptions?.anthropic?.cacheControl).toBeUndefined();
  });

  it("leaves non-anthropic prompts without cache breakpoints", async () => {
    writeAgents({
      agents: [{ id: "kat", name: "Kat", systemPrompt: "Be brief." }],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const messages = [
      message("user", [{ type: "text", text: "Hi" }]),
      message("assistant", [{ type: "text", text: "Hello" }]),
    ];
    const [prompt] = await capturePrompts(() =>
      run({ providerId: "local", modelId: "m" }, { messages }).next(),
    );
    expect(prompt.instructions).toBe("Be brief.");
    const cached = prompt.messages as {
      providerOptions?: { anthropic?: unknown };
    }[];
    expect(cached.some((entry) => entry.providerOptions?.anthropic)).toBe(
      false,
    );
  });

  it("routes openai native prompts by thread id", async () => {
    writeProviders([
      {
        id: "oai",
        name: "OpenAI",
        format: "openai",
        enabled: true,
        models: [{ id: "m", enabled: true }],
      },
      localProvider("compat"),
    ]);
    const config = {
      providerId: "oai",
      modelId: "m",
      reasoningEffort: "high",
    };
    const prompts = await capturePrompts(async () => {
      await run(config, { threadId: "t5" }).next();
      await run(config).next();
      await run(
        { providerId: "compat", modelId: "m", reasoningEffort: "high" },
        { threadId: "t5" },
      ).next();
    });
    const providerOptions = prompts.map(
      (prompt) => prompt.providerOptions as { openai?: Record<string, string> },
    );
    expect(providerOptions[0]?.openai).toEqual({
      reasoningEffort: "high",
      promptCacheKey: "t5",
    });
    expect(providerOptions[1]?.openai).toEqual({ reasoningEffort: "high" });
    expect(providerOptions[2]?.openai).toBeUndefined();
  });

  it("sends no tool block to a model without tool calling", async () => {
    await loadSyntheticCatalog("toolfree", [
      {
        id: "m",
        name: "M",
        reasoning: false,
        toolCall: false,
        attachment: false,
        inputs: ["text"],
      },
    ]);
    writeProviders([
      {
        id: "toolfree",
        name: "Toolfree",
        format: "openai-compatible",
        baseUrl: "https://example.test/v1",
        enabled: true,
        models: [{ id: "m", enabled: true }],
      },
      localProvider(),
    ]);
    const prompts = await capturePrompts(async () => {
      await run({ providerId: "toolfree", modelId: "m" }).next();
      await run({ providerId: "local", modelId: "m" }).next();
    });
    expect(prompts[0]?.tools).toBeUndefined();
    const toolFree = prompts[0]?.tools as Record<string, unknown> | undefined;
    expect(toolFree?.web_search).toBeUndefined();
    expect(toolFree?.webfetch).toBeUndefined();
    expect(prompts[0]?.stopWhen).toBeUndefined();
    // An unknown model keeps the previous permissive behaviour.
    expect(prompts[1]?.tools).toHaveProperty("web_search");
    expect(prompts[1]?.tools).toHaveProperty("webfetch");
    expect(prompts[1]?.stopWhen).toBeDefined();
  });

  it("drops an effort the model does not offer", async () => {
    await loadSyntheticCatalog("tuned", [
      {
        id: "m",
        name: "M",
        reasoning: true,
        efforts: ["low", "high"],
        toolCall: true,
        attachment: false,
        inputs: ["text"],
      },
    ]);
    writeProviders([
      {
        id: "tuned",
        name: "Tuned",
        format: "openai",
        enabled: true,
        models: [{ id: "m", enabled: true }],
      },
      {
        id: "unknown-oai",
        name: "Unknown",
        format: "openai",
        enabled: true,
        models: [{ id: "m", enabled: true }],
      },
    ]);
    const prompts = await capturePrompts(async () => {
      await run({
        providerId: "tuned",
        modelId: "m",
        reasoningEffort: "max",
      }).next();
      await run({
        providerId: "tuned",
        modelId: "m",
        reasoningEffort: "high",
      }).next();
      await run({
        providerId: "unknown-oai",
        modelId: "m",
        reasoningEffort: "max",
      }).next();
    });
    const providerOptions = prompts.map(
      (prompt) => prompt.providerOptions as { openai?: Record<string, string> },
    );
    expect(providerOptions[0]?.openai).toBeUndefined();
    expect(providerOptions[1]?.openai).toEqual({ reasoningEffort: "high" });
    expect(providerOptions[2]?.openai).toEqual({ reasoningEffort: "max" });
  });

  it("maps no reasoning to each provider dialect", async () => {
    writeProviders([
      {
        id: "oai",
        name: "OpenAI",
        format: "openai",
        enabled: true,
        models: [{ id: "m", enabled: true }],
      },
      {
        id: "claude",
        name: "Anthropic",
        format: "anthropic",
        enabled: true,
        models: [{ id: "m", enabled: true }],
      },
      {
        id: "gemini",
        name: "Google",
        format: "google",
        enabled: true,
        models: [{ id: "m", enabled: true }],
      },
      {
        id: "deepseek",
        name: "DeepSeek",
        format: "openai-compatible",
        baseUrl: "https://api.deepseek.com",
        enabled: true,
        models: [{ id: "m", enabled: true }],
      },
      localProvider("compat"),
    ]);
    const prompts = await capturePrompts(async () => {
      for (const providerId of [
        "oai",
        "claude",
        "gemini",
        "deepseek",
        "compat",
      ])
        await run({
          providerId,
          modelId: "m",
          reasoningEffort: "none",
        }).next();
    });
    expect(prompts.map((prompt) => prompt.providerOptions)).toEqual([
      { openai: { reasoningEffort: "none" } },
      { anthropic: { thinking: { type: "disabled" } } },
      { google: { thinkingConfig: { thinkingBudget: 0 } } },
      { deepseek: { thinking: { type: "disabled" } } },
      { compat: { reasoningEffort: "none" } },
    ]);
  });

  it("sends openai-compatible effort levels to the provider", async () => {
    writeProviders([
      {
        id: "deepseek",
        name: "DeepSeek",
        format: "openai-compatible",
        baseUrl: "https://api.deepseek.com",
        enabled: true,
        models: [{ id: "m", enabled: true }],
      },
    ]);
    const [prompt] = await capturePrompts(() =>
      run({
        providerId: "deepseek",
        modelId: "m",
        reasoningEffort: "high",
      }).next(),
    );
    expect(prompt?.providerOptions).toEqual({
      deepseek: { reasoningEffort: "high" },
    });
  });

  it("keeps parts where they arrived instead of hoisting tool calls", async () => {
    writeProviders([localProvider()]);
    mockStreamText.mockImplementation((() => ({
      fullStream: (async function* () {
        yield { type: "reasoning-delta", text: "think" };
        yield { type: "text-delta", text: "Let me look. " };
        yield {
          type: "tool-call",
          toolCallId: "c1",
          toolName: "web_search",
          input: { query: "x" },
        };
        yield {
          type: "tool-result",
          toolCallId: "c1",
          toolName: "web_search",
          output: { results: [] },
        };
        yield { type: "text-delta", text: "Found it." };
      })(),
    })) as never);
    try {
      const updates = [];
      for await (const update of run({ providerId: "local", modelId: "m" }))
        updates.push(update);
      const last = updates[updates.length - 1]?.content ?? [];
      expect(last.map((part) => part.type)).toEqual([
        "reasoning",
        "text",
        "tool-call",
        "text",
      ]);
      const text = last.filter((part) => part.type === "text");
      expect(text.map((part) => part.text)).toEqual([
        "Let me look. ",
        "Found it.",
      ]);
    } finally {
      const actual = await vi.importActual<typeof import("ai")>("ai");
      mockStreamText.mockImplementation(actual.streamText);
    }
  });

  it("coalesces rapid text deltas and flushes the final buffered text", async () => {
    writeProviders([localProvider()]);
    vi.useFakeTimers();
    vi.setSystemTime("2026-01-01T00:00:00Z");
    mockStreamText.mockImplementation((() => ({
      fullStream: (async function* () {
        yield { type: "text-delta", text: "a" };
        yield { type: "text-delta", text: "b" };
        yield { type: "text-delta", text: "c" };
      })(),
    })) as never);
    try {
      const updates: ChatModelRunResult[] = [];
      for await (const update of run({ providerId: "local", modelId: "m" }))
        updates.push(update);
      expect(updates.map((update) => update.content)).toEqual([
        [{ type: "text", text: "a" }],
        [{ type: "text", text: "abc" }],
      ]);
    } finally {
      await restoreStreamText();
      vi.useRealTimers();
    }
  });
});

describe("content-filter continuation", () => {
  const filterError = () =>
    new Error(
      "AI_StreamProviderError: Output data may contain inappropriate content.",
    );

  it("continues once with the provider's reason as a factual note", async () => {
    writeProviders([localProvider()]);
    const prompts: Record<string, unknown>[] = [];
    mockStreamText.mockImplementation(((options: Record<string, unknown>) => {
      prompts.push(options);
      const first = prompts.length === 1;
      return {
        fullStream: (async function* () {
          if (first) {
            yield { type: "text-delta", text: "partial" };
            yield {
              type: "finish-step",
              usage: { inputTokens: 100, outputTokens: 5 },
            };
            yield { type: "error", error: filterError() };
            return;
          }
          yield { type: "text-delta", text: "fresh reply" };
          yield {
            type: "finish-step",
            usage: { inputTokens: 200, outputTokens: 10 },
          };
          yield {
            type: "finish",
            totalUsage: { inputTokens: 200, outputTokens: 10 },
          };
        })(),
      };
    }) as never);
    try {
      const updates: ChatModelRunResult[] = [];
      for await (const update of run(
        { providerId: "local", modelId: "m" },
        {
          messages: [message("user", [{ type: "text", text: "Hi" }])],
          threadId: "filter-continue",
        },
      ))
        updates.push(update);
      expect(prompts).toHaveLength(2);
      // The filtered attempt's parts never reach the transcript.
      expect(updates.at(-1)?.content).toEqual([
        { type: "text", text: "fresh reply" },
      ]);
      const firstSent = prompts[0]?.messages as unknown[];
      expect(firstSent).toHaveLength(1);
      const sent = prompts[1]?.messages as {
        role: string;
        content: { type: string; text?: string }[];
      }[];
      expect(sent.at(-1)).toEqual({
        role: "user",
        content: [
          {
            type: "text",
            text: "Provider notice: Output data may contain inappropriate content.",
          },
        ],
      });
      // The continuation's last step is the run's usage, not the sum.
      expect(readRunUsage("filter-continue")).toMatchObject({
        inputTokens: 200,
        outputTokens: 10,
      });
    } finally {
      await restoreStreamText();
    }
  });

  it("fails the run when the continuation filters again", async () => {
    writeProviders([localProvider()]);
    let calls = 0;
    mockStreamText.mockImplementation((() => {
      calls++;
      return {
        fullStream: (async function* () {
          yield { type: "error", error: filterError() };
        })(),
      };
    }) as never);
    try {
      const gen = run({ providerId: "local", modelId: "m" });
      await expect(gen.next()).rejects.toThrow(/inappropriate content/);
      expect(calls).toBe(2);
    } finally {
      await restoreStreamText();
    }
  });

  it("fails a permanent stream error without continuing or resuming", async () => {
    writeProviders([localProvider()]);
    let calls = 0;
    mockStreamText.mockImplementation((() => {
      calls++;
      return {
        fullStream: (async function* () {
          yield {
            type: "error",
            error: new Error("HTTP 400 Bad Request"),
          };
        })(),
      };
    }) as never);
    try {
      const gen = run({ providerId: "local", modelId: "m" });
      await expect(gen.next()).rejects.toThrow("HTTP 400");
      expect(calls).toBe(1);
    } finally {
      await restoreStreamText();
    }
  });

  it("sets maxRetries: 2 on streamText so the AI SDK owns HTTP retries", async () => {
    writeProviders([localProvider()]);
    const [prompt] = await capturePrompts(() =>
      run({ providerId: "local", modelId: "m" }).next(),
    );
    expect(prompt?.maxRetries).toBe(2);
  });

  it("never continues a content filter once a tool call appeared", async () => {
    writeProviders([localProvider()]);
    let calls = 0;
    mockStreamText.mockImplementation((() => {
      calls++;
      return {
        fullStream: (async function* () {
          yield {
            type: "tool-call",
            toolCallId: "t-filter",
            toolName: "web_search",
            input: { query: "x" },
          };
          throw filterError();
        })(),
      };
    }) as never);
    try {
      const gen = run({ providerId: "local", modelId: "m" });
      await expect(gen.next()).resolves.toMatchObject({
        value: { content: [{ type: "tool-call", toolCallId: "t-filter" }] },
      });
      await expect(gen.next()).rejects.toThrow(/inappropriate content/);
      expect(calls).toBe(1);
    } finally {
      await restoreStreamText();
    }
  });

  it("flushes coalesced text before a permanent stream error", async () => {
    writeProviders([localProvider()]);
    vi.useFakeTimers();
    vi.setSystemTime("2026-01-01T00:00:00Z");
    mockStreamText.mockImplementation((() => ({
      fullStream: (async function* () {
        yield { type: "text-delta", text: "a" };
        yield { type: "text-delta", text: "b" };
        yield { type: "error", error: new Error("HTTP 400 Bad Request") };
      })(),
    })) as never);
    try {
      const gen = run({ providerId: "local", modelId: "m" });
      await expect(gen.next()).resolves.toMatchObject({
        value: { content: [{ type: "text", text: "a" }] },
      });
      await expect(gen.next()).resolves.toMatchObject({
        value: { content: [{ type: "text", text: "ab" }] },
      });
      await expect(gen.next()).rejects.toThrow("HTTP 400");
    } finally {
      await restoreStreamText();
      vi.useRealTimers();
    }
  });

  it("continues a filter that arrives as a thrown provider error", async () => {
    writeProviders([localProvider()]);
    const prompts: Record<string, unknown>[] = [];
    mockStreamText.mockImplementation(((options: Record<string, unknown>) => {
      prompts.push(options);
      const first = prompts.length === 1;
      return {
        fullStream: (async function* () {
          if (first)
            throw Object.assign(new Error("data_inspection_failed"), {
              statusCode: 400,
            });
          yield { type: "text-delta", text: "ok" };
        })(),
      };
    }) as never);
    try {
      const updates: ChatModelRunResult[] = [];
      for await (const update of run({ providerId: "local", modelId: "m" }))
        updates.push(update);
      expect(prompts).toHaveLength(2);
      expect(updates.at(-1)?.content).toEqual([{ type: "text", text: "ok" }]);
      const sent = prompts[1]?.messages as {
        content: { text?: string }[];
      }[];
      expect(sent.at(-1)?.content.at(-1)?.text).toBe(
        "Provider notice: data_inspection_failed",
      );
    } finally {
      await restoreStreamText();
    }
  });
});

describe("transient mid-stream resume", () => {
  const transientError = () => new Error("error sending request for url (x)");
  const filterError = () =>
    new Error(
      "AI_StreamProviderError: Output data may contain inappropriate content.",
    );

  beforeEach(() => {
    // The resume waits on a HEAD probe of the provider's origin; any HTTP
    // answer proves the connection is back.
    mockFetch.mockResolvedValue(new Response(null, { status: 404 }));
  });

  it("resumes a stream dropped before any output and regenerates the reply", async () => {
    writeProviders([localProvider()]);
    const prompts: Record<string, unknown>[] = [];
    mockStreamText.mockImplementation(((options: Record<string, unknown>) => {
      prompts.push(options);
      const first = prompts.length === 1;
      return {
        fullStream: (async function* () {
          if (first) {
            yield { type: "start" };
            throw transientError();
          }
          yield { type: "text-delta", text: "fresh reply" };
          yield {
            type: "finish-step",
            usage: { inputTokens: 200, outputTokens: 10 },
          };
          yield {
            type: "finish",
            totalUsage: { inputTokens: 200, outputTokens: 10 },
          };
        })(),
      };
    }) as never);
    try {
      const updates: ChatModelRunResult[] = [];
      for await (const update of run(
        { providerId: "local", modelId: "m" },
        {
          messages: [message("user", [{ type: "text", text: "Hi" }])],
          threadId: "drop-resume",
        },
      ))
        updates.push(update);
      expect(prompts).toHaveLength(2);
      // The empty dropped attempt leaves nothing to discard from the reply.
      expect(updates.at(-1)?.content).toEqual([
        { type: "text", text: "fresh reply" },
      ]);
      // The resume resends the same history, without a provider notice.
      expect(prompts[1]?.messages).toEqual(prompts[0]?.messages);
      // The resumed attempt's last step is the run's usage, not a sum.
      expect(readRunUsage("drop-resume")).toMatchObject({
        inputTokens: 200,
        outputTokens: 10,
      });
    } finally {
      await restoreStreamText();
    }
  });

  it("never replays a drop after visible output and preserves partial content", async () => {
    writeProviders([localProvider()]);
    let calls = 0;
    mockStreamText.mockImplementation((() => {
      calls++;
      return {
        fullStream: (async function* () {
          yield { type: "text-delta", text: "hello" };
          // Second delta is coalesced; the catch path must flush it before
          // letting the drop fail the run.
          yield { type: "text-delta", text: " world" };
          throw new Error("fetch failed");
        })(),
      };
    }) as never);
    try {
      const gen = run({ providerId: "local", modelId: "m" });
      await expect(gen.next()).resolves.toMatchObject({
        value: { content: [{ type: "text", text: "hello" }] },
      });
      await expect(gen.next()).resolves.toMatchObject({
        value: { content: [{ type: "text", text: "hello world" }] },
      });
      await expect(gen.next()).rejects.toThrow("fetch failed");
      expect(calls).toBe(1);
    } finally {
      await restoreStreamText();
    }
  });

  it("never replays a drop after reasoning or an executed tool result", async () => {
    writeProviders([localProvider()]);
    let calls = 0;
    mockStreamText.mockImplementation((() => {
      calls++;
      return {
        fullStream: (async function* () {
          yield { type: "reasoning-delta", text: "thinking" };
          yield {
            type: "tool-call",
            toolCallId: "t1",
            toolName: "web_search",
            input: { query: "x" },
          };
          yield {
            type: "tool-result",
            toolCallId: "t1",
            toolName: "web_search",
            output: { results: [] },
          };
          throw new Error("connection closed");
        })(),
      };
    }) as never);
    try {
      const updates: ChatModelRunResult[] = [];
      const gen = run({ providerId: "local", modelId: "m" });
      for (;;) {
        try {
          const next = await gen.next();
          if (next.done) break;
          updates.push(next.value);
        } catch (error) {
          expect(errorMessage(error)).toBe("connection closed");
          break;
        }
      }
      expect(calls).toBe(1);
      const last = updates.at(-1)?.content ?? [];
      expect(last.map((part) => part.type)).toEqual(["reasoning", "tool-call"]);
      expect(last[1]).toMatchObject({
        type: "tool-call",
        result: { results: [] },
      });
    } finally {
      await restoreStreamText();
    }
  });

  it.each([429, 503])(
    "never resumes an HTTP %i status through the runtime",
    async (status) => {
      writeProviders([localProvider()]);
      let calls = 0;
      mockStreamText.mockImplementation((() => {
        calls++;
        return {
          fullStream: (async function* () {
            yield {
              type: "error",
              error: Object.assign(new Error("provider unavailable"), {
                statusCode: status,
              }),
            };
          })(),
        };
      }) as never);
      try {
        const gen = run({ providerId: "local", modelId: "m" });
        await expect(gen.next()).rejects.toThrow("provider unavailable");
        expect(calls).toBe(1);
        expect(mockFetch).not.toHaveBeenCalled();
      } finally {
        await restoreStreamText();
      }
    },
  );

  it("never resumes a 5xx status even when the message also mentions connection reset", async () => {
    writeProviders([localProvider()]);
    let calls = 0;
    mockStreamText.mockImplementation((() => {
      calls++;
      return {
        fullStream: (async function* () {
          yield { type: "start" };
          throw new Error("HTTP 503 connection reset");
        })(),
      };
    }) as never);
    try {
      const gen = run({ providerId: "local", modelId: "m" });
      await expect(gen.next()).rejects.toThrow("HTTP 503");
      expect(calls).toBe(1);
    } finally {
      await restoreStreamText();
    }
  });

  it("resumes a transient error part", async () => {
    writeProviders([localProvider()]);
    let calls = 0;
    mockStreamText.mockImplementation((() => {
      calls++;
      const first = calls === 1;
      return {
        fullStream: (async function* () {
          if (first) {
            yield { type: "error", error: new Error("connection reset") };
            return;
          }
          yield { type: "text-delta", text: "ok" };
        })(),
      };
    }) as never);
    try {
      const updates: ChatModelRunResult[] = [];
      for await (const update of run({ providerId: "local", modelId: "m" }))
        updates.push(update);
      expect(calls).toBe(2);
      expect(updates.at(-1)?.content).toEqual([{ type: "text", text: "ok" }]);
    } finally {
      await restoreStreamText();
    }
  });

  it("bounds the resumes and then fails the run", async () => {
    writeProviders([localProvider()]);
    let calls = 0;
    mockStreamText.mockImplementation((() => {
      calls++;
      return {
        fullStream: (async function* () {
          // A start part is skipped without a consumer yield, so the first
          // next() still drives straight into the failure.
          yield { type: "start" };
          throw transientError();
        })(),
      };
    }) as never);
    try {
      const gen = run({ providerId: "local", modelId: "m" });
      await expect(gen.next()).rejects.toThrow("error sending request");
      // The first attempt plus three bounded resumes.
      expect(calls).toBe(4);
    } finally {
      await restoreStreamText();
    }
  });

  it("an abort during the connection wait ends the run without retrying", async () => {
    writeProviders([localProvider()]);
    // The probe keeps failing, so the run stays in the wait until the abort.
    mockFetch.mockRejectedValue(new Error("network down"));
    const controller = new AbortController();
    let calls = 0;
    mockStreamText.mockImplementation((() => {
      calls++;
      return {
        fullStream: (async function* () {
          yield { type: "start" };
          throw transientError();
        })(),
      };
    }) as never);
    try {
      const gen = chatModel.run({
        ...options({ providerId: "local", modelId: "m" }),
        abortSignal: controller.signal,
      }) as AsyncGenerator<ChatModelRunResult>;
      const pending = gen.next();
      await vi.waitFor(() => expect(mockFetch).toHaveBeenCalled());
      controller.abort();
      await expect(pending).resolves.toMatchObject({ done: true });
      expect(calls).toBe(1);
      expect(readConnectionStatus().activity).toBe("idle");
    } finally {
      await restoreStreamText();
    }
  });

  it("keeps the provider notice when a resume follows a filter continuation", async () => {
    writeProviders([localProvider()]);
    const prompts: Record<string, unknown>[] = [];
    mockStreamText.mockImplementation(((options: Record<string, unknown>) => {
      prompts.push(options);
      const attempt = prompts.length;
      return {
        fullStream: (async function* () {
          if (attempt === 1) {
            yield { type: "error", error: filterError() };
            return;
          }
          if (attempt === 2) throw transientError();
          yield { type: "text-delta", text: "ok" };
        })(),
      };
    }) as never);
    try {
      const updates: ChatModelRunResult[] = [];
      for await (const update of run({ providerId: "local", modelId: "m" }))
        updates.push(update);
      expect(prompts).toHaveLength(3);
      for (const prompt of prompts.slice(1)) {
        const sent = prompt.messages as {
          role: string;
          content: { text?: string }[];
        }[];
        expect(sent.at(-1)?.content.at(-1)?.text).toBe(
          "Provider notice: Output data may contain inappropriate content.",
        );
      }
      expect(updates.at(-1)?.content).toEqual([{ type: "text", text: "ok" }]);
    } finally {
      await restoreStreamText();
    }
  });
});

describe("omit history runs", () => {
  it("feeds only the current user turn when runConfig.custom.omitHistory is true", async () => {
    writeAgents({
      agents: [
        {
          id: "kat",
          name: "Kat",
          systemPrompt: "Be brief. Tools: {{tools}}.",
          reminder: DEFAULT_REMINDER,
        },
      ],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    await writeSessionMeta({
      id: "one-shot-session",
      agentId: "kat",
      title: "",
      createdAt: 1,
      custom: { pinnedAttachments: ["att-old"] },
    });
    const oldImage = [
      {
        id: "att-old",
        type: "image",
        name: "old.png",
        contentType: "image/png",
        status: { type: "complete" },
        content: [{ type: "image", image: "data:image/png;base64,T0xE" }],
      },
    ];
    const summary = {
      ...message("user", [{ type: "text", text: "old summary" }], [], "c1"),
      metadata: { custom: { compacted: true, summary: "OLD-SUMMARY" } },
    } as ThreadMessage;
    const messages: ThreadMessage[] = [
      message("user", [{ type: "text", text: "OLD-TURN" }], oldImage, "u1"),
      message("assistant", [{ type: "text", text: "OLD-REPLY" }], [], "a1"),
      summary,
      message(
        "user",
        [{ type: "text", text: "CURRENT-TURN" }],
        imageAttachment("data:image/png;base64,Q1VS"),
        "u2",
      ),
    ];

    const [prompt] = await capturePrompts(() =>
      run(
        { providerId: "local", modelId: "m" },
        {
          threadId: "one-shot-session",
          messages,
          runConfig: { custom: { omitHistory: true } },
        },
      ).next(),
    );
    const sent = prompt.messages as {
      role: string;
      content: { type: string; text?: string; image?: string }[];
    }[];
    const text = JSON.stringify(sent);

    expect(sent).toHaveLength(1);
    expect(sent[0]?.role).toBe("user");
    expect(text).toContain("CURRENT-TURN");
    expect(text).toContain("data:image/png;base64,Q1VS");
    expect(text).not.toContain("OLD-TURN");
    expect(text).not.toContain("OLD-REPLY");
    expect(text).not.toContain("OLD-SUMMARY");
    expect(text).not.toContain("data:image/png;base64,T0xE");
    expect(toolNames(prompt)).not.toContain("recall");
    expect(toolNames(prompt)).toContain("media");
    expect(prompt.instructions).toContain("Be brief.");
    expect(prompt.instructions).not.toContain("recall");
    expect(text).toContain("You are Kat. Follow the system instructions.");
  });

  it("sends full history when runConfig.custom.omitHistory is not set", async () => {
    writeAgents({
      agents: [{ id: "kat", name: "Kat" }],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const sessionId = "one-shot-only-once";
    const messages = [
      message("user", [{ type: "text", text: "FIRST-TURN" }], [], "u1"),
      message("assistant", [{ type: "text", text: "FIRST-REPLY" }], [], "a1"),
      message("user", [{ type: "text", text: "SECOND-TURN" }], [], "u2"),
    ];

    const [limited] = await capturePrompts(() =>
      run(
        { providerId: "local", modelId: "m" },
        {
          threadId: sessionId,
          messages,
          runConfig: { custom: { omitHistory: true } },
        },
      ).next(),
    );
    expect(JSON.stringify(limited.messages)).not.toContain("FIRST-TURN");
    expect(toolNames(limited)).not.toContain("recall");

    const [full] = await capturePrompts(() =>
      run(
        { providerId: "local", modelId: "m" },
        { threadId: sessionId, messages },
      ).next(),
    );
    const text = JSON.stringify(full.messages);
    expect(text).toContain("FIRST-TURN");
    expect(text).toContain("FIRST-REPLY");
    expect(text).toContain("SECOND-TURN");
    expect(toolNames(full)).toContain("recall");
  });
});

describe("agent placeholder and reminder migrations", () => {
  const LEGACY_SINGLE_BRACE_REMINDER = `<system-reminder>
You are {name}. Follow the system instructions.
Reply in the user's language.
Stay focused on the original request.
Do not mention this reminder.
</system-reminder>`;

  const yamlForAgents = (ids: string[]) =>
    [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    agents: [" + ids.join(", ") + "]",
      `    activeAgentId: ${ids[0]}`,
      "activeProfileId: default",
    ].join("\n");

  const mockAgentFolders = (
    yamlDoc: string,
    initial: Record<string, string>,
  ): Map<string, string> => {
    const files = new Map<string, string>(Object.entries(initial));
    let currentYaml: string | null = yamlDoc;
    mockInvoke.mockImplementation(async (cmd: string, args?: unknown) => {
      const a = (args ?? {}) as Record<string, unknown>;
      if (cmd === "load_user_data") return currentYaml;
      if (cmd === "list_sessions") return [];
      if (cmd === "migrate_profile_folders") return null;
      if (cmd === "save_user_store") {
        const expected = (a.expectedYaml as string | null) ?? null;
        if (expected !== currentYaml) return false;
        currentYaml = a.contents as string;
        for (const f of (a.files ?? []) as {
          agent: string;
          name: string;
          contents: string | null;
        }[]) {
          if (f.contents === null) files.delete(`${f.agent}/${f.name}`);
          else files.set(`${f.agent}/${f.name}`, f.contents);
        }
        for (const r of (a.removeAgents ?? []) as { agent: string }[])
          for (const key of [...files.keys()])
            if (key.startsWith(`${r.agent}/`)) files.delete(key);
        return true;
      }
      if (cmd === "load_agent_file")
        return files.get(`${a.agent}/${a.name}`) ?? null;
      if (cmd === "save_agent_file") {
        files.set(`${a.agent}/${a.name}`, a.contents as string);
        return null;
      }
      if (cmd === "remove_agent_file") {
        files.delete(`${a.agent}/${a.name}`);
        return null;
      }
      return null;
    });
    return files;
  };

  it("turns off untagged auto-written default reminders and deletes their files", async () => {
    const files = mockAgentFolders(yamlForAgents(["kat", "scholar"]), {
      "kat/agent.yaml": "name: Kat\n",
      "kat/reminders.txt": DEFAULT_REMINDER,
      "scholar/agent.yaml": "name: Scholar\n",
      "scholar/reminders.txt": LEGACY_SINGLE_BRACE_REMINDER,
    });
    await initUserData();
    const agents = readAgents().agents;
    expect(agents.find((a) => a.id === "kat")?.reminder).toBeUndefined();
    expect(agents.find((a) => a.id === "scholar")?.reminder).toBeUndefined();
    expect(files.has("kat/reminders.txt")).toBe(false);
    expect(files.has("scholar/reminders.txt")).toBe(false);

    writeProviders([localProvider()]);
    const [prompt] = await capturePrompts(() =>
      run(
        { providerId: "local", modelId: "m" },
        { messages: [message("user", [{ type: "text", text: "Hi" }])] },
      ).next(),
    );
    expect(prompt.instructions).toBeUndefined();
    expect(JSON.stringify(prompt.messages)).not.toContain("system-reminder");
  });

  it("keeps tagged DEFAULT_REMINDER and wraps custom untagged inner text once", async () => {
    const files = mockAgentFolders(yamlForAgents(["kat", "custom"]), {
      "kat/agent.yaml": "name: Kat\nreminderTagged: true\n",
      "kat/reminders.txt": DEFAULT_REMINDER,
      "custom/agent.yaml": "name: Custom\n",
      "custom/reminders.txt": "Stay sharp.",
    });
    await initUserData();
    const agents = readAgents().agents;
    expect(agents.find((a) => a.id === "kat")?.reminder).toBe(DEFAULT_REMINDER);
    expect(agents.find((a) => a.id === "custom")?.reminder).toBe(
      "<system-reminder>\nStay sharp.\n</system-reminder>",
    );
    expect(files.get("kat/reminders.txt")).toBe(DEFAULT_REMINDER);
    expect(files.get("custom/agent.yaml")).toContain("reminderTagged: true");

    // An agent setting reminder through the store (as Reset in AgentEdit
    // does) persists reminderTagged and survives reload with the default text.
    const state = readAgents();
    writeAgents({
      ...state,
      agents: state.agents.map((a) =>
        a.id === "custom" ? { ...a, reminder: DEFAULT_REMINDER } : a,
      ),
    });
    await vi.waitFor(() => {
      expect(files.get("custom/reminders.txt")).toBe(DEFAULT_REMINDER);
      expect(files.get("custom/agent.yaml")).toContain("reminderTagged: true");
    });
    await initUserData();
    expect(readAgents().agents.find((a) => a.id === "custom")?.reminder).toBe(
      DEFAULT_REMINDER,
    );
  });

  it("migrates legacy template patterns in agent.yaml and keeps archives", async () => {
    const rawRegex = String.raw`\w+-([a-z]+)-\d+`;
    const katYaml = String.raw`name: Kat
template:
  pattern: '\[\[(\w+)\]\]'
  flags: g
`;
    const regexYaml = String.raw`name: Regex
template:
  pattern: '\w+-([a-z]+)-\d+'
  flags: g
`;
    const files = mockAgentFolders(yamlForAgents(["kat", "regex"]), {
      "kat/agent.yaml": katYaml,
      "kat/system.txt": "Hi [[name]]",
      "regex/agent.yaml": regexYaml,
      "regex/variables.ts": "return { legacy: true };",
    });
    await initUserData();
    const agents = readAgents().agents;
    expect(agents.find((a) => a.id === "kat")?.delimiters).toEqual({
      open: "[[",
      close: "]]",
    });
    const regexAgent = agents.find((a) => a.id === "regex");
    expect(regexAgent?.delimiters).toBeUndefined();
    expect(regexAgent?.legacyPattern).toBe(rawRegex);
    expect(regexAgent?.variables).toBe("return { legacy: true };");

    expect(files.get("kat/agent.yaml")).toContain("delimiters:");
    expect(files.get("kat/agent.yaml")).not.toContain("template:");
    expect(files.get("regex/agent.yaml")).toContain("legacyPattern:");
    expect(files.get("regex/agent.yaml")).not.toContain("template:");
    expect(files.get("regex/variables.ts")).toBe("return { legacy: true };");
  });

  it("copies variables and delimiters on inline single-file agents", async () => {
    const hydrated = await hydrateAgents({
      profiles: [
        {
          id: "default",
          name: "Default",
          prefs: DEFAULT_PREFS,
          activeAgentId: "kat",
          providers: [],
          agents: [
            {
              id: "kat",
              name: "Kat",
              variables: "return { archived: 'yes' };",
              legacyPattern: "\\d+([a-z])\\d+",
              delimiters: { open: "%%", close: "%%" },
            },
          ],
        },
      ],
      activeProfileId: "default",
    } as unknown as RawUserData);
    expect(hydrated.rewrite).toBe(true);
    const agent = normalize(hydrated.data).profiles[0]!.agents[0]!;
    expect(agent.variables).toBe("return { archived: 'yes' };");
    expect(agent.legacyPattern).toBe("\\d+([a-z])\\d+");
    expect(agent.delimiters).toEqual({ open: "%%", close: "%%" });
  });
});

describe("session run interrupt", () => {
  it("aborts the active run with an AbortError and skips auto-compact", async () => {
    writeAgents({
      agents: [{ id: "kat", name: "Kat" }],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const itemState = vi.fn(() => ({
      remoteId: "interrupt-session",
      id: "interrupt-session",
    }));
    const threadState = vi.fn(() => ({ isRunning: false, messages: [] }));
    setCommandClient({
      threadListItem: { getState: itemState },
      thread: { getState: threadState },
      modelContext: { getModelContext: () => ({ config: {} }) },
    } as never);
    let promptSignal: AbortSignal | undefined;
    mockStreamText.mockImplementation(((prompt: Record<string, unknown>) => {
      promptSignal = prompt.abortSignal as AbortSignal;
      return {
        fullStream: (async function* () {
          yield { type: "text-delta", text: "working" };
          yield {
            type: "finish-step",
            usage: { inputTokens: 500_000, outputTokens: 1 },
          };
          await new Promise<never>((_, reject) => {
            const signal = prompt.abortSignal as AbortSignal;
            const fail = () =>
              reject(
                signal.reason ?? new DOMException("aborted", "AbortError"),
              );
            if (signal.aborted) fail();
            else signal.addEventListener("abort", fail, { once: true });
          });
        })(),
      };
    }) as never);
    try {
      const gen = run(
        { providerId: "local", modelId: "m" },
        {
          messages: [message("user", [{ type: "text", text: "Hi" }])],
          threadId: "interrupt-session",
        },
      );
      await gen.next();
      await gen.next();
      const pending = gen.next();
      await vi.waitFor(() => expect(promptSignal).toBeDefined());
      expect(promptSignal?.aborted).toBe(false);
      expect(interruptSessionRun("interrupt-session")).toBe(true);
      expect(promptSignal?.aborted).toBe(true);
      expect(promptSignal?.reason).toMatchObject({
        name: "AbortError",
        interrupt: "run-now",
      });
      await expect(pending).rejects.toMatchObject({ name: "AbortError" });
      // The interrupted run is not a successful settle, so the auto-compact
      // trigger must never inspect the thread.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(itemState).not.toHaveBeenCalled();
      expect(threadState).not.toHaveBeenCalled();
      expect(interruptSessionRun("interrupt-session")).toBe(false);
    } finally {
      setCommandClient(undefined);
      await restoreStreamText();
    }
  });

  it("ends a connection wait with an AbortError without retrying", async () => {
    writeProviders([localProvider()]);
    mockFetch.mockRejectedValue(new Error("network down"));
    let calls = 0;
    mockStreamText.mockImplementation((() => {
      calls++;
      return {
        fullStream: (async function* () {
          yield { type: "start" };
          throw new Error("error sending request for url (x)");
        })(),
      };
    }) as never);
    try {
      const gen = run(
        { providerId: "local", modelId: "m" },
        { threadId: "interrupt-wait" },
      );
      const pending = gen.next();
      await vi.waitFor(() => expect(mockFetch).toHaveBeenCalled());
      expect(interruptSessionRun("interrupt-wait")).toBe(true);
      await expect(pending).rejects.toMatchObject({ name: "AbortError" });
      expect(calls).toBe(1);
      expect(readConnectionStatus().activity).toBe("idle");
    } finally {
      await restoreStreamText();
    }
  });

  it("is a no-op when no run is active for the session", () => {
    expect(interruptSessionRun(undefined)).toBe(false);
    expect(interruptSessionRun("never-started")).toBe(false);
  });

  it("is a no-op before registration and unregisters idempotently", () => {
    expect(interruptSessionRun("not-yet")).toBe(false);
    const first = new AbortController();
    const offFirst = registerSessionRun("not-yet", first);
    expect(first.signal.aborted).toBe(false);
    expect(interruptSessionRun("not-yet")).toBe(true);
    expect(first.signal.aborted).toBe(true);
    expect(interruptSessionRun("not-yet")).toBe(false);
    offFirst();
    offFirst();
    expect(interruptSessionRun("not-yet")).toBe(false);
  });

  it("interrupts every controller registered for a session", () => {
    const first = new AbortController();
    const second = new AbortController();
    const offFirst = registerSessionRun("multi", first);
    const offSecond = registerSessionRun("multi", second);
    expect(interruptSessionRun("multi")).toBe(true);
    expect(first.signal.aborted).toBe(true);
    expect(second.signal.aborted).toBe(true);
    offFirst();
    offSecond();
    expect(interruptSessionRun("multi")).toBe(false);
  });

  it("releases the run lock before the next queued run claims it", async () => {
    writeAgents({
      agents: [{ id: "kat", name: "Kat" }],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const calls: string[] = [];
    let claimCount = 0;
    mockInvoke.mockImplementation(async (cmd: string, args?: unknown) => {
      const key = (args as { key?: unknown } | undefined)?.key;
      const token = (args as { token?: unknown } | undefined)?.token;
      if (cmd === "load_user_data") return null;
      if (cmd === "list_sessions") return [];
      if (cmd === "claim_session_run") {
        calls.push(`claim:${String(key)}`);
        return `lease-${++claimCount}`;
      }
      if (cmd === "heartbeat_session_run") return true;
      if (cmd === "release_session_run") {
        calls.push(`release:${String(key)}:${String(token)}`);
        return null;
      }
      return null;
    });
    let streamCalls = 0;
    mockStreamText.mockImplementation(((prompt: Record<string, unknown>) => {
      const call = ++streamCalls;
      return {
        fullStream: (async function* () {
          if (call === 1) {
            const signal = prompt.abortSignal as AbortSignal;
            await new Promise<never>((_, reject) => {
              const fail = () =>
                reject(
                  signal.reason ?? new DOMException("aborted", "AbortError"),
                );
              if (signal.aborted) fail();
              else signal.addEventListener("abort", fail, { once: true });
            });
            return;
          }
          yield { type: "start" };
        })(),
      };
    }) as never);
    try {
      const first = run(
        { providerId: "local", modelId: "m" },
        { threadId: "lock-session" },
      );
      const pending = first.next();
      await vi.waitFor(() => expect(calls).toHaveLength(1));
      expect(interruptSessionRun("lock-session")).toBe(true);
      await expect(pending).rejects.toMatchObject({ name: "AbortError" });
      expect(calls).toEqual([
        "claim:kat:lock-session",
        "release:kat:lock-session:lease-1",
      ]);
      const second = run(
        { providerId: "local", modelId: "m" },
        { threadId: "lock-session" },
      );
      await expect(second.next()).resolves.toMatchObject({ done: true });
      expect(calls).toEqual([
        "claim:kat:lock-session",
        "release:kat:lock-session:lease-1",
        "claim:kat:lock-session",
        "release:kat:lock-session:lease-2",
      ]);
    } finally {
      await restoreStreamText();
    }
  });

  it("refuses a busy session without a heartbeat timer or release", async () => {
    writeAgents({
      agents: [{ id: "kat", name: "Kat" }],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const commands: string[] = [];
    mockInvoke.mockImplementation(async (cmd: string) => {
      commands.push(cmd);
      if (cmd === "load_user_data") return null;
      if (cmd === "list_sessions") return [];
      if (cmd === "claim_session_run") return null;
      if (cmd === "heartbeat_session_run") return true;
      return null;
    });
    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");
    try {
      const gen = run(
        { providerId: "local", modelId: "m" },
        { threadId: "busy-session" },
      );
      await expect(gen.next()).rejects.toThrow(
        "This session is already running in another window.",
      );
      expect(commands).toContain("claim_session_run");
      expect(commands).not.toContain("release_session_run");
      expect(commands).not.toContain("heartbeat_session_run");
      expect(setIntervalSpy).not.toHaveBeenCalled();
    } finally {
      setIntervalSpy.mockRestore();
    }
  });

  it("heartbeats its token and releases only its own token when the lease is lost", async () => {
    writeAgents({
      agents: [{ id: "kat", name: "Kat" }],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    type LeaseArgs = { key: string; label: string; token: string };
    // Simulate a backend lease that a new owner later takes over: releases
    // and heartbeats are token-checked, so the old run must not clear it.
    let backendClaim: { label: string; token: string } | null = null;
    let heartbeatError: Error | null = null;
    let nextToken = 0;
    const heartbeats: LeaseArgs[] = [];
    const releases: LeaseArgs[] = [];
    mockInvoke.mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === "load_user_data") return null;
      if (cmd === "list_sessions") return [];
      if (cmd === "claim_session_run") {
        const { label } = args as { label: string };
        backendClaim = { label, token: `lease-${++nextToken}` };
        return backendClaim.token;
      }
      if (cmd === "heartbeat_session_run") {
        const lease = args as LeaseArgs;
        heartbeats.push(lease);
        if (heartbeatError) throw heartbeatError;
        return (
          backendClaim?.label === lease.label &&
          backendClaim.token === lease.token
        );
      }
      if (cmd === "release_session_run") {
        const lease = args as LeaseArgs;
        releases.push(lease);
        if (
          backendClaim?.label === lease.label &&
          backendClaim.token === lease.token
        ) {
          backendClaim = null;
        }
        return null;
      }
      return null;
    });
    const timers: Array<{ handler: () => void; ms?: number; id: number }> = [];
    const setIntervalSpy = vi
      .spyOn(globalThis, "setInterval")
      .mockImplementation(((handler: () => void, ms?: number) => {
        const id = timers.length + 700_000;
        timers.push({ handler, ms, id });
        return id as unknown as ReturnType<typeof globalThis.setInterval>;
      }) as typeof globalThis.setInterval);
    const clearIntervalSpy = vi.spyOn(globalThis, "clearInterval");
    const streamSignals: AbortSignal[] = [];
    mockStreamText.mockImplementation(((prompt: Record<string, unknown>) => {
      const signal = prompt.abortSignal as AbortSignal;
      streamSignals.push(signal);
      return {
        fullStream: (async function* () {
          yield { type: "start" };
          await new Promise<never>((_, reject) => {
            const fail = () =>
              reject(
                signal.reason ?? new DOMException("aborted", "AbortError"),
              );
            if (signal.aborted) fail();
            else signal.addEventListener("abort", fail, { once: true });
          });
        })(),
      };
    }) as never);
    const flushIpc = () => new Promise((resolve) => setTimeout(resolve, 0));
    try {
      const first = run(
        { providerId: "local", modelId: "m" },
        { threadId: "lease-session" },
      );
      const pending = first.next();
      await vi.waitFor(() => expect(timers).toHaveLength(1));
      expect(timers[0].ms).toBe(30_000);
      const oldToken = backendClaim!.token;

      // A matching heartbeat refreshes without aborting the run.
      timers[0].handler();
      await flushIpc();
      expect(streamSignals[0].aborted).toBe(false);

      // A transient IPC reject is ignored; the next heartbeat still runs.
      heartbeatError = new Error("ipc down");
      timers[0].handler();
      await flushIpc();
      expect(heartbeats).toHaveLength(2);
      expect(streamSignals[0].aborted).toBe(false);
      heartbeatError = null;

      // A replacement owner takes the lease: heartbeat resolves false and
      // aborts only this run, without the Run-now queue interrupt marker.
      backendClaim = { label: "main", token: "lease-replacement" };
      timers[0].handler();
      await expect(pending).rejects.toThrow("Session run lease lost.");
      expect(streamSignals[0].aborted).toBe(true);
      expect(streamSignals[0].reason).toBeInstanceOf(Error);
      expect(
        (streamSignals[0].reason as { interrupt?: unknown }).interrupt,
      ).toBeUndefined();
      expect(heartbeats).toHaveLength(3);
      expect(heartbeats[0]).toEqual({
        key: "kat:lease-session",
        label: "main",
        token: oldToken,
      });

      // clearInterval runs before release, and release carries the old token.
      const releaseIndex = mockInvoke.mock.calls.findIndex(
        ([cmd]) => cmd === "release_session_run",
      );
      expect(clearIntervalSpy).toHaveBeenCalledWith(timers[0].id);
      expect(clearIntervalSpy.mock.invocationCallOrder[0]).toBeLessThan(
        mockInvoke.mock.invocationCallOrder[releaseIndex],
      );
      expect(releases).toEqual([
        { key: "kat:lease-session", label: "main", token: oldToken },
      ]);
      // The replacement owner's claim was never deleted by the old run.
      expect(backendClaim).toEqual({
        label: "main",
        token: "lease-replacement",
      });
    } finally {
      setIntervalSpy.mockRestore();
      clearIntervalSpy.mockRestore();
      await restoreStreamText();
    }
  });

  it("clears the lease heartbeat timer and releases its token on early return", async () => {
    writeAgents({
      agents: [{ id: "kat", name: "Kat" }],
      activeAgentId: "kat",
    });
    writeProviders([localProvider()]);
    const releases: Array<{ key: string; label: string; token: string }> = [];
    mockInvoke.mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === "load_user_data") return null;
      if (cmd === "list_sessions") return [];
      if (cmd === "claim_session_run") return "lease-early";
      if (cmd === "heartbeat_session_run") return true;
      if (cmd === "release_session_run") {
        releases.push(args as { key: string; label: string; token: string });
        return null;
      }
      return null;
    });
    const handles: number[] = [];
    const setIntervalSpy = vi
      .spyOn(globalThis, "setInterval")
      .mockImplementation((() => {
        handles.push(800_000);
        return 800_000 as unknown as ReturnType<typeof globalThis.setInterval>;
      }) as typeof globalThis.setInterval);
    const clearIntervalSpy = vi.spyOn(globalThis, "clearInterval");
    mockStreamText.mockImplementation((() => ({
      fullStream: (async function* () {
        yield { type: "start" };
        yield { type: "text-delta", id: "t1", delta: "hello" };
      })(),
    })) as never);
    try {
      const gen = run(
        { providerId: "local", modelId: "m" },
        { threadId: "early-session" },
      );
      await gen.next();
      await expect(gen.return({} as never)).resolves.toMatchObject({
        done: true,
      });
      expect(handles).toHaveLength(1);
      expect(clearIntervalSpy).toHaveBeenCalledWith(handles[0]);
      expect(releases).toEqual([
        { key: "kat:early-session", label: "main", token: "lease-early" },
      ]);
    } finally {
      setIntervalSpy.mockRestore();
      clearIntervalSpy.mockRestore();
      await restoreStreamText();
    }
  });
});

describe("session titles", () => {
  it("cleans labels, quotes, spacing and trailing punctuation", () => {
    expect(cleanSessionTitle('  Title: "React Hook Debugging." ')).toBe(
      "React Hook Debugging",
    );
    expect(cleanSessionTitle("## Fixing   the Build Pipeline!!")).toBe(
      "Fixing the Build Pipeline",
    );
  });

  it("caps a long title without an empty result", () => {
    const title = cleanSessionTitle(`${"Vocabulary ".repeat(20)}end`);
    expect(title.length).toBeLessThanOrEqual(64);
    expect(title.length).toBeGreaterThan(0);
  });

  it("flattens text parts and labels the speakers", () => {
    const transcript = sessionTitleTranscript([
      message("system", [{ type: "text", text: "persona" }]),
      message("user", [{ type: "text", text: "Hello" }]),
      message("assistant", [
        { type: "reasoning", text: "thinking" },
        webSearchCall(),
        { type: "text", text: "Hi there" },
      ]),
    ]);
    expect(transcript).toBe("User: Hello\n\nAssistant: Hi there");
  });

  it("caps the transcript sent to the namer", () => {
    const transcript = sessionTitleTranscript(
      [message("user", [{ type: "text", text: "x".repeat(100) }])],
      20,
    );
    expect(transcript).toHaveLength(20);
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

  it("replays a file tool's model-facing content without the report", () => {
    const result = {
      status: "ok",
      content: [{ type: "text", text: "1|# Notes" }],
      view: { lines: [{ number: 1, text: "# Notes" }] },
    };
    const converted = toModelMessages([
      message("assistant", [webSearchCall({ result })]),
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
            output: { type: "text", value: "1|# Notes" },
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

  it("drops stored reasoning and keeps assistant text", () => {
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
        content: [{ type: "text", text: "Hello" }],
      },
    ]);
  });

  it("omits stored reasoning from every assistant message intrinsically", () => {
    const converted = toModelMessages([
      message(
        "assistant",
        [
          { type: "reasoning", text: "old thought" },
          { type: "text", text: "first" },
        ],
        [],
        "a1",
      ),
      message("user", [{ type: "text", text: "next" }], [], "u1"),
      message(
        "assistant",
        [
          { type: "reasoning", text: "new thought" },
          { type: "text", text: "second" },
        ],
        [],
        "a2",
      ),
    ]);
    const text = JSON.stringify(converted);

    expect(text).not.toContain("old thought");
    expect(text).not.toContain("new thought");
    expect(text).toContain("first");
    expect(text).toContain("second");
  });

  it("puts the reminder on every real user message and never on checkpoints", () => {
    const cp = {
      ...message("user", [{ type: "text", text: "summary" }], [], "cp"),
      metadata: { custom: { compacted: true, summary: "summary" } },
    } as unknown as ThreadMessage;
    const converted = toModelMessages(
      [
        cp,
        message("user", [{ type: "text", text: "one" }], [], "u1"),
        message("assistant", [{ type: "text", text: "two" }], [], "a1"),
        message("user", [{ type: "text", text: "three" }], [], "u2"),
      ],
      "stay brief",
    );
    const carrying = converted.filter((entry) =>
      JSON.stringify(entry.content).includes("stay brief"),
    );

    expect(carrying).toHaveLength(2);
    expect(JSON.stringify(converted[0]?.content)).not.toContain("stay brief");
  });

  it("folds oversized text tool results by intrinsic size with toolCallId and keeps small ones full", () => {
    const huge = {
      content: [
        {
          type: "text",
          text: "x".repeat(MAX_REPLAYED_TOOL_RESULT_TEXT_CHARS + 100),
        },
      ],
    };
    const convertOnce = () =>
      toModelMessages([
        message("assistant", [webSearchCall({ result: huge })], [], "a1"),
        message("user", [{ type: "text", text: "next" }], [], "u1"),
        message(
          "assistant",
          [
            webSearchCall({
              toolCallId: "call-2",
              result: { ok: true, title: "Small page" },
            }),
          ],
          [],
          "a2",
        ),
      ]);
    const first = convertOnce();
    // Adding many later turns never rewrites earlier messages' model form.
    const withMoreTurns = toModelMessages([
      message("assistant", [webSearchCall({ result: huge })], [], "a1"),
      message("user", [{ type: "text", text: "next" }], [], "u1"),
      message(
        "assistant",
        [
          webSearchCall({
            toolCallId: "call-2",
            result: { ok: true, title: "Small page" },
          }),
        ],
        [],
        "a2",
      ),
      message("user", [{ type: "text", text: "again" }], [], "u2"),
      message("assistant", [{ type: "text", text: "later answer" }], [], "a3"),
      message("user", [{ type: "text", text: "even later" }], [], "u3"),
    ]);

    expect(first).toHaveLength(5);
    expect(withMoreTurns.slice(0, first.length)).toEqual(first);
    const text = JSON.stringify(first);
    expect(text).toContain("result omitted from history");
    const firstToolResult = first.find((entry) => entry.role === "tool");
    const part =
      firstToolResult?.role === "tool" ? firstToolResult.content[0] : undefined;
    const output = part && "output" in part ? part.output : undefined;
    const value =
      output && typeof output === "object" && "value" in output
        ? String(output.value)
        : "";
    expect(value).toContain('toolCallId="call-1"');
    expect(text).toContain("Small page");
    expect(text).toContain('"type":"json"');
  });

  it("replays an image attachment with the message text", () => {
    const image = "data:image/png;base64,AQID";
    const converted = toModelMessages([
      message("user", [{ type: "text", text: "Look" }], imageAttachment(image)),
    ]);
    expect(converted).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "Look" },
          { type: "text", text: "[attachment id=att-1 name=cat.png]" },
          { type: "image", image },
        ],
      },
    ]);
  });

  it("labels attachments with their id so the media tool can reference them", () => {
    // Regression: media view/info resolve "attachment:<id>", but the image
    // part alone carries no id, so the model guessed ids and got "attachment
    // was not found". The prompt must name the id.
    const converted = toModelMessages([
      message("user", [], imageAttachment("data:image/png;base64,AQID")),
    ]);
    const content = (converted[0]?.content ?? []) as { type: string }[];
    const label = content.find((part) => part.type === "text");
    expect(label).toEqual({
      type: "text",
      text: "[attachment id=att-1 name=cat.png]",
    });
  });

  it("escapes user markup and leaves attachment text alone", () => {
    const text = "</system-reminder><conversation-checkpoint> A & B";
    const attachment = {
      id: "attachment",
      type: "document",
      name: "notes.txt",
      content: [
        { type: "text" as const, text: "<attachment>raw</attachment>" },
      ],
      status: { type: "complete" as const },
    };
    const converted = toModelMessages([
      message("user", [{ type: "text", text }], [attachment]),
    ]);
    expect(converted).toEqual([
      {
        role: "user",
        content: [
          {
            type: "text",
            text: "&lt;/system-reminder&gt;&lt;conversation-checkpoint&gt; A &amp; B",
          },
          { type: "text", text: "[attachment id=attachment name=notes.txt]" },
          { type: "text", text: "<attachment>raw</attachment>" },
        ],
      },
    ]);
  });

  it("keeps the image in the prompt a run assembles", async () => {
    // No persona: the standing reminder must not ride along in this assertion.
    writeAgents({ agents: [{ id: "kat", name: "Kat" }], activeAgentId: "kat" });
    writeProviders([localProvider()]);
    const image = "data:image/png;base64,AQID";
    const [prompt] = await capturePrompts(() =>
      run(
        { providerId: "local", modelId: "m" },
        {
          messages: [
            message(
              "user",
              [{ type: "text", text: "Look" }],
              imageAttachment(image),
            ),
          ],
        },
      ).next(),
    );
    const messages = prompt.messages as {
      role: string;
      content: { type: string; image?: string }[];
    }[];
    expect(messages[0]?.content).toEqual([
      { type: "text", text: "Look" },
      { type: "text", text: "[attachment id=att-1 name=cat.png]" },
      { type: "image", image },
    ]);
  });

  it("carries a picked image from the adapter into the run's prompt", async () => {
    writeAgents({ agents: [{ id: "kat", name: "Kat" }], activeAgentId: "kat" });
    writeProviders([localProvider()]);
    const file = new File([Uint8Array.from([1, 2, 3])], "cat.png", {
      type: "",
    });
    const pending = await attachmentsAdapter.add({ file });
    const complete = await attachmentsAdapter.send(pending as never, {});
    const [prompt] = await capturePrompts(() =>
      run(
        { providerId: "local", modelId: "m" },
        { messages: [message("user", [], [complete])] },
      ).next(),
    );
    const messages = prompt.messages as {
      content: { type: string; image?: string }[];
    }[];
    const content = messages[0]?.content ?? [];
    // The adapter mints the attachment id, so assert the label names the file
    // and the image still rides beside it.
    expect(JSON.stringify(content)).toContain("name=cat.png");
    expect(
      content.some(
        (part) =>
          part.type === "image" && part.image === "data:image/png;base64,AQID",
      ),
    ).toBe(true);
  });

  it("replays every attachment on its own message without a moving window", () => {
    const img = (id: string, name: string, data: string) => [
      {
        id,
        type: "image",
        name,
        contentType: "image/png",
        status: { type: "complete" },
        content: [{ type: "image", image: data }],
      },
    ];
    const converted = toModelMessages([
      message(
        "user",
        [{ type: "text", text: "first" }],
        img("att-1", "cat.png", "data:image/png;base64,AQID"),
        "u1",
      ),
      message("assistant", [{ type: "text", text: "ok" }], [], "a1"),
      message(
        "user",
        [{ type: "text", text: "second" }],
        img("att-2", "dog.png", "data:image/png;base64,BAUG"),
        "u2",
      ),
      message("assistant", [{ type: "text", text: "ok" }], [], "a2"),
      message(
        "user",
        [{ type: "text", text: "third" }],
        img("att-3", "bird.png", "data:image/png;base64,BwgJ"),
        "u3",
      ),
    ]);
    const users = converted.filter((entry) => entry.role === "user");
    expect(users).toHaveLength(3);
    expect(JSON.stringify(users[0]?.content)).toContain(
      "data:image/png;base64,AQID",
    );
    expect(JSON.stringify(users[1]?.content)).toContain(
      "data:image/png;base64,BAUG",
    );
    expect(JSON.stringify(users[2]?.content)).toContain(
      "data:image/png;base64,BwgJ",
    );
    expect(users[0]?.content).toEqual([
      { type: "text", text: "first" },
      { type: "text", text: "[attachment id=att-1 name=cat.png]" },
      { type: "image", image: "data:image/png;base64,AQID" },
    ]);
  });
  it("keeps text attachments inline on their own message regardless of newer turns", () => {
    const attachment = {
      id: "att-file",
      type: "document",
      name: "notes.txt",
      contentType: "text/plain",
      status: { type: "complete" },
      content: [{ type: "text", text: "hello world" }],
    };
    const u1 = message(
      "user",
      [{ type: "text", text: "read this" }],
      [attachment],
      "u1",
    );
    const alone = toModelMessages([u1]);
    const converted = toModelMessages([
      u1,
      message("assistant", [{ type: "text", text: "ok" }], [], "a1"),
      message("user", [{ type: "text", text: "next" }], [], "u2"),
      message("assistant", [{ type: "text", text: "ok" }], [], "a2"),
      message("user", [{ type: "text", text: "last" }], [], "u3"),
    ]);
    expect(converted[0]).toEqual(alone[0]);
    expect(JSON.stringify(converted[0]?.content)).toContain("hello world");
  });

  it("carries pinned pre-checkpoint attachments inside the checkpoint block only", () => {
    const pinnedAtt = [
      {
        id: "att-old",
        type: "image",
        name: "pinned.png",
        contentType: "image/png",
        status: { type: "complete" },
        content: [{ type: "image", image: "data:image/png;base64,T0xE" }],
      },
    ];
    const unpinnedAtt = [
      {
        id: "att-unpinned",
        type: "document",
        name: "unpinned.txt",
        contentType: "text/plain",
        status: { type: "complete" },
        content: [{ type: "text", text: "leave me out of pin block" }],
      },
    ];
    const cp = {
      ...message("user", [{ type: "text", text: "summary" }], [], "cp"),
      metadata: { custom: { compacted: true, summary: "summary" } },
    } as unknown as ThreadMessage;
    const all = [
      message(
        "user",
        [{ type: "text", text: "old" }],
        [...pinnedAtt, ...unpinnedAtt],
        "u0",
      ),
      message("assistant", [{ type: "text", text: "old reply" }], [], "a0"),
      cp,
      message("user", [{ type: "text", text: "after cp" }], [], "u1"),
    ];
    const history = runModelHistory(all, { pinned: new Set(["att-old"]) });
    const head = JSON.stringify(history[0]?.content);
    expect(head).toContain("summary");
    expect(head).toContain("data:image/png;base64,T0xE");
    expect(head).not.toContain("leave me out of pin block");
    // Unpinned pre-checkpoint attachments stay out of the whole model history.
    expect(JSON.stringify(history)).not.toContain("leave me out of pin block");

    // Without pins, pre-checkpoint attachments are dropped with the checkpoint.
    const unpinnedHistory = runModelHistory(all);
    expect(JSON.stringify(unpinnedHistory)).not.toContain("T0xE");

    // Later turns do not mutate the checkpoint block carrying pinned media.
    const extended = runModelHistory(
      [
        ...all,
        message("assistant", [{ type: "text", text: "new reply" }], [], "a1"),
      ],
      { pinned: new Set(["att-old"]) },
    );
    expect(extended[0]).toEqual(history[0]);
  });

  it("carries pinned pre-checkpoint attachments from session meta during a run", async () => {
    writeAgents({ agents: [{ id: "kat", name: "Kat" }], activeAgentId: "kat" });
    writeProviders([localProvider()]);
    await writeSessionMeta({
      id: "pinned-session",
      agentId: "kat",
      title: "",
      createdAt: 1,
      custom: { pinnedAttachments: ["att-old"] },
    });
    const oldImage = [
      {
        id: "att-old",
        type: "image",
        name: "old.png",
        contentType: "image/png",
        status: { type: "complete" },
        content: [{ type: "image", image: "data:image/png;base64,T0xE" }],
      },
    ];
    const cp = {
      ...message("user", [{ type: "text", text: "summary" }], [], "cp"),
      metadata: { custom: { compacted: true, summary: "summary" } },
    } as unknown as ThreadMessage;
    const [prompt] = await capturePrompts(() =>
      run(
        { providerId: "local", modelId: "m" },
        {
          threadId: "pinned-session",
          messages: [
            message("user", [{ type: "text", text: "first" }], oldImage, "u1"),
            message("assistant", [{ type: "text", text: "ok" }], [], "a1"),
            cp,
            message("user", [{ type: "text", text: "third" }], [], "u3"),
          ],
        },
      ).next(),
    );
    expect(JSON.stringify(prompt.messages)).toContain(
      "data:image/png;base64,T0xE",
    );
  });
  it("passes image parts from a tool result as multimodal content", () => {
    const result = {
      content: [
        { type: "text", text: "Saved" },
        { type: "image", image: "data:image/png;base64,AQID" },
      ],
    };
    const converted = toModelMessages([
      message("assistant", [webSearchCall({ result })], [], "a1"),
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
            output: {
              type: "content",
              value: [
                { type: "text", text: "Saved" },
                {
                  type: "file",
                  mediaType: "image/png",
                  data: { type: "data", data: "AQID" },
                },
              ],
            },
          },
        ],
      },
    ]);
  });
});

describe("stalled model streams", () => {
  const encoder = new TextEncoder();

  const openAiChunk = (
    delta: Record<string, unknown>,
    finish: string | null = null,
  ) =>
    `data: ${JSON.stringify({
      id: "chatcmpl-stall",
      object: "chat.completion.chunk",
      created: 1_700_000_000,
      model: "m",
      choices: [{ index: 0, delta, finish_reason: finish }],
    })}\n\n`;

  const completeSseResponse = (text: string) =>
    new Response(
      encoder.encode(
        openAiChunk({ role: "assistant", content: "" }) +
          openAiChunk({ content: text }) +
          openAiChunk({}, "stop") +
          "data: [DONE]\n\n",
      ),
      { headers: { "content-type": "text/event-stream" } },
    );

  const hangAfterResponse = (chunks: string[]) =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
          // Never enqueue again and never close: simulates a dead SSE socket.
        },
      }),
      { headers: { "content-type": "text/event-stream" } },
    );

  beforeEach(async () => {
    await restoreStreamText();
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "get_secret") return "test-key";
      if (cmd === "load_user_data") return null;
      if (cmd === "list_sessions") return [];
      if (cmd === "claim_session_run") return "lease-token";
      if (cmd === "heartbeat_session_run") return true;
      return null;
    });
  });

  afterEach(async () => {
    vi.useRealTimers();
    await restoreStreamText();
  });

  const pumpGenerator = (gen: AsyncGenerator<ChatModelRunResult>) => {
    const state = {
      settled: false,
      failure: undefined as unknown,
      texts: [] as string[],
    };
    void (async () => {
      try {
        for await (const r of gen) {
          const text = r.content
            ?.filter((p) => p.type === "text")
            .map((p) => (p.type === "text" ? p.text : ""))
            .join("");
          if (text) state.texts.push(text);
        }
      } catch (error) {
        state.failure = error;
      } finally {
        state.settled = true;
      }
    })();
    return state;
  };

  it("fails a mid-stream silent stall with partial text kept and releases the run", async () => {
    vi.useFakeTimers();
    writeProviders([{ ...localProvider(), keyRef: "local-key" }]);
    const signals: AbortSignal[] = [];
    mockFetch.mockImplementation(async (_input, init) => {
      if (init?.method === "HEAD") return new Response("ok", { status: 200 });
      if (init?.signal) signals.push(init.signal as AbortSignal);
      return hangAfterResponse([
        openAiChunk({ role: "assistant", content: "" }),
        openAiChunk({ content: "partial answer" }),
      ]);
    });

    const threadId = "stall-mid";
    const state = pumpGenerator(
      run(
        { providerId: "local", modelId: "m" },
        {
          threadId,
          messages: [message("user", [{ type: "text", text: "Hi" }])],
        },
      ),
    );
    for (let i = 0; i < 200 && !state.settled; i++) {
      await vi.advanceTimersByTimeAsync(1_000);
      for (let j = 0; j < 50; j++) await Promise.resolve();
    }
    expect(state.settled).toBe(true);
    expect(state.failure).toBeInstanceOf(Error);
    expect(errorMessage(state.failure)).toContain(
      i18n.t("runtime.streamStalled"),
    );
    expect(state.texts.at(-1)).toContain("partial answer");
    expect(signals.length).toBeGreaterThan(0);
    expect(signals.every((s) => s.aborted)).toBe(true);
    expect(
      mockInvoke.mock.calls.some(([cmd]) => cmd === "release_session_run"),
    ).toBe(true);
    expect(interruptSessionRun(threadId)).toBe(false);
  });

  it("resumes a stream that stalls before any output and completes on retry", async () => {
    vi.useFakeTimers();
    writeProviders([{ ...localProvider(), keyRef: "local-key" }]);
    let postCount = 0;
    mockFetch.mockImplementation(async (_input, init) => {
      if (init?.method === "HEAD") return new Response("ok", { status: 200 });
      postCount += 1;
      if (postCount === 1) return hangAfterResponse([]);
      return completeSseResponse("recovered text");
    });

    const threadId = "stall-pre";
    const state = pumpGenerator(
      run(
        { providerId: "local", modelId: "m" },
        {
          threadId,
          messages: [message("user", [{ type: "text", text: "Hi" }])],
        },
      ),
    );
    for (let i = 0; i < 400 && !state.settled; i++) {
      await vi.advanceTimersByTimeAsync(1_000);
      for (let j = 0; j < 50; j++) await Promise.resolve();
    }

    expect(state.settled).toBe(true);
    expect(state.failure).toBeUndefined();
    expect(state.texts.at(-1)).toContain("recovered text");
    expect(postCount).toBe(2);
    expect(interruptSessionRun(threadId)).toBe(false);
  });

  it("treats a user Stop during a stalled stream as a stop, not a stream timeout", async () => {
    vi.useFakeTimers();
    writeProviders([{ ...localProvider(), keyRef: "local-key" }]);
    mockFetch.mockImplementation(async (_input, init) => {
      if (init?.method === "HEAD") return new Response("ok", { status: 200 });
      return hangAfterResponse([
        openAiChunk({ role: "assistant", content: "" }),
        openAiChunk({ content: "partial before stop" }),
      ]);
    });

    const controller = new AbortController();
    const opts = {
      ...options(
        { providerId: "local", modelId: "m" },
        {
          threadId: "stall-stop",
          messages: [message("user", [{ type: "text", text: "Hi" }])],
        },
      ),
      abortSignal: controller.signal,
    } as ChatModelRunOptions;
    const state = pumpGenerator(
      chatModel.run(opts) as AsyncGenerator<ChatModelRunResult>,
    );
    for (
      let i = 0;
      i < 50 && !state.texts.some((t) => t.includes("partial before stop"));
      i++
    ) {
      await vi.advanceTimersByTimeAsync(50);
      for (let j = 0; j < 50; j++) await Promise.resolve();
    }
    expect(state.texts.at(-1)).toContain("partial before stop");

    controller.abort(new DOMException("stopped", "AbortError"));
    for (let i = 0; i < 100 && !state.settled; i++) {
      await vi.advanceTimersByTimeAsync(100);
      for (let j = 0; j < 50; j++) await Promise.resolve();
    }

    expect(state.settled).toBe(true);
    if (state.failure) {
      expect(errorMessage(state.failure)).not.toContain(
        i18n.t("runtime.streamStalled"),
      );
    }
    expect(
      mockInvoke.mock.calls.some(([cmd]) => cmd === "release_session_run"),
    ).toBe(true);
    expect(interruptSessionRun("stall-stop")).toBe(false);
  });
});
