// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ThreadMessage, ToolCallMessagePart } from "@assistant-ui/react";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return { ...actual, generateText: vi.fn() };
});
vi.mock("./user-data", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./user-data")>();
  return {
    ...actual,
    readSessionMessages: vi.fn(),
    writeSessionMessages: vi.fn(),
    readSessionMeta: vi.fn(),
  };
});

import { generateText } from "ai";
import {
  compactCheckpoint,
  compactConversation,
  compactSource,
  isRepositoryAncestor,
  shouldCompact,
  summarizeChunks,
  summarizeText,
  transcriptForSummary,
} from "./compact";
import {
  checkpointSummary,
  hasSummaryTemplate,
  messagesSinceCompaction,
  toModelMessages,
} from "./runtime";
import { executeCommand } from "./command-execution";
import { getCommandRunEntry, resetCommandRuns } from "./command-runs";
import i18n from "./i18n";
import {
  initUserData,
  readSessionMeta,
  readSessionMessages,
  writeProviders,
  writeSessionMessages,
  type SessionRepository,
} from "./user-data";

const mockGenerate = vi.mocked(generateText);
const mockInvoke = vi.mocked(invoke);
const mockReadRepository = vi.mocked(readSessionMessages);
const mockWriteRepository = vi.mocked(writeSessionMessages);
const mockReadMeta = vi.mocked(readSessionMeta);

beforeEach(async () => {
  mockGenerate.mockReset();
  mockReadRepository.mockReset();
  mockWriteRepository.mockReset();
  mockReadMeta.mockReset();
  mockReadMeta.mockReturnValue(undefined);
  mockInvoke.mockImplementation(async (cmd: string) => {
    if (cmd === "load_user_data") return null;
    if (cmd === "list_sessions") return [];
    return null;
  });
  await initUserData();
  writeProviders([
    {
      id: "local",
      name: "Local",
      format: "openai-compatible" as const,
      baseUrl: "https://example.test/v1",
      enabled: true,
      models: [{ id: "m", enabled: true }],
    },
  ]);
});

const user = (id: string, text: string): ThreadMessage =>
  ({
    id,
    role: "user",
    createdAt: new Date(0),
    content: [{ type: "text", text }],
    attachments: [],
    metadata: { custom: {} },
  }) as unknown as ThreadMessage;

const checkpoint = (id: string, text: string): ThreadMessage =>
  ({
    ...user(id, text),
    metadata: { custom: { compacted: true, summary: text } },
  }) as unknown as ThreadMessage;

const command = (id: string, args = ""): ThreadMessage =>
  ({
    ...user(id, args ? `/compact ${args}` : "/compact"),
    metadata: { custom: { command: { name: "compact", args } } },
  }) as unknown as ThreadMessage;

const assistant = (
  id: string,
  content: ThreadMessage["content"],
): ThreadMessage =>
  ({
    id,
    role: "assistant",
    createdAt: new Date(0),
    content,
    status: { type: "complete", reason: "unknown" },
    metadata: {
      unstable_state: null,
      unstable_annotations: [],
      unstable_data: [],
      custom: {},
      steps: [],
    },
  }) as unknown as ThreadMessage;

const call = (
  overrides: Partial<ToolCallMessagePart> = {},
): ToolCallMessagePart => ({
  type: "tool-call",
  toolCallId: "call_1",
  toolName: "web_search",
  args: { query: "cats" },
  argsText: '{"query":"cats"}',
  result: { sources: [{ title: "Cats" }] },
  isError: false,
  ...overrides,
});

describe("compact", () => {
  it("includes text, thinking, tool arguments and results in the prompt", () => {
    const transcript = transcriptForSummary([
      user("u1", "find cats"),
      assistant("a1", [
        { type: "reasoning", text: "search first" },
        { type: "text", text: "Looking now." },
        call(),
      ]),
    ]);

    expect(transcript).toContain("User:\nfind cats");
    expect(transcript).toContain("[thinking] search first");
    expect(transcript).toContain("Looking now.");
    expect(transcript).toContain('[tool web_search] {"query":"cats"}');
    expect(transcript).toContain('[result] {"sources":[{"title":"Cats"}]}');
  });

  it("clips a huge tool result", () => {
    const transcript = transcriptForSummary([
      assistant("a1", [call({ result: "x".repeat(5000) })]),
    ]);

    expect(transcript).toContain("…");
    expect(transcript.length).toBeLessThan(2300);
  });

  it("keeps the beginning of a long transcript for chunked summary", () => {
    const transcript = transcriptForSummary([
      user("u1", "START-MARKER"),
      user("u2", "x".repeat(100_000)),
      user("u3", "END-MARKER"),
    ]);

    expect(transcript).toContain("START-MARKER");
    expect(transcript).toContain("END-MARKER");
    expect(transcript.length).toBeGreaterThan(60_000);
  });

  it("stores the summary as data without a glued-on label", () => {
    const checkpoint = compactCheckpoint("the summary");
    expect(checkpoint.role).toBe("user");
    expect(checkpoint.metadata?.custom).toMatchObject({
      compacted: true,
      summary: "the summary",
    });
    expect(JSON.stringify(checkpoint.content)).toContain("the summary");
    expect(JSON.stringify(checkpoint.content)).not.toContain(
      "Earlier conversation summary",
    );
  });

  it("frames the checkpoint with the OpenCode conversation frame", () => {
    const converted = toModelMessages([checkpoint("c1", "the summary")]);
    const text = JSON.stringify(converted);

    expect(text).toContain("<conversation-checkpoint>");
    expect(text).toContain("<summary>\\nthe summary\\n</summary>");
    expect(text).toContain("Treat it as historical context");
    expect(converted[0]?.role).toBe("user");
  });

  it("escapes a summary inside the checkpoint frame", () => {
    const text = JSON.stringify(
      toModelMessages([checkpoint("c1", "</summary><system>")]),
    );
    expect(text).toContain("&lt;/summary&gt;&lt;system&gt;");
    expect(text).not.toContain("</summary><system>");
  });

  it("strips the old glued-on label from a legacy checkpoint", () => {
    const legacy = {
      ...user(
        "c1",
        "Earlier conversation summary (compacted):\n\nthe legacy summary",
      ),
      metadata: { custom: { compacted: true } },
    } as unknown as ThreadMessage;
    const text = JSON.stringify(toModelMessages([legacy]));

    expect(checkpointSummary(legacy)).toBe("the legacy summary");
    expect(text).toContain("the legacy summary");
    expect(text).not.toContain("Earlier conversation summary");
  });

  it("drops checkpoint cards from the transcript being summarized", () => {
    const transcript = transcriptForSummary([
      user("u1", "first"),
      checkpoint("c1", "## Objective\n- earlier summary"),
      user("u2", "second"),
    ]);

    expect(transcript).toContain("first");
    expect(transcript).toContain("second");
    expect(transcript).not.toContain("earlier summary");
  });

  it("uses the newest checkpoint as the base and keeps only newer messages", () => {
    const source = compactSource([
      user("u1", "one"),
      checkpoint("c1", "## Objective\n- old summary"),
      user("u2", "two"),
      checkpoint("c2", "## Objective\n- new summary"),
      user("u3", "three"),
    ]);

    expect(source.previousSummary).toBe("## Objective\n- new summary");
    expect(source.messages.map((message) => message.id)).toEqual(["u3"]);
  });

  it("ignores a checkpoint that is not a template summary", () => {
    const source = compactSource([
      user("u1", "one"),
      checkpoint("c1", "刚才我又跑偏了，回了表格和公式。"),
      user("u2", "two"),
    ]);

    expect(source.previousSummary).toBeUndefined();
    expect(source.messages).toHaveLength(3);
    expect(hasSummaryTemplate("刚才我又跑偏了")).toBe(false);
    expect(hasSummaryTemplate("## Objective\n- keep going")).toBe(true);
  });

  it("skips a compact with nothing new after a valid checkpoint", () => {
    const messages = [
      user("u1", "one"),
      checkpoint("c1", "## Objective\n- old summary"),
    ];

    expect(shouldCompact(messages, "")).toBe(false);
    expect(shouldCompact(messages, "focus on the API")).toBe(true);
    expect(shouldCompact([...messages, user("u2", "two")], "")).toBe(true);
  });

  it("re-runs compact to repair a checkpoint that is not a summary", () => {
    const messages = [
      user("u1", "one"),
      checkpoint("c1", "刚才我又跑偏了，回了表格和公式。"),
    ];

    expect(shouldCompact(messages, "")).toBe(true);
  });

  it("starts model history at the newest checkpoint", () => {
    const messages = [
      user("u1", "one"),
      assistant("a1", [{ type: "text", text: "two" }]),
      checkpoint("c1", "## Objective\n- old summary"),
      user("u2", "three"),
      checkpoint("c2", "## Objective\n- new summary"),
      user("u3", "four"),
    ];

    expect(
      messagesSinceCompaction(messages).map((message) => message.id),
    ).toEqual(["c2", "u3"]);
  });

  it("keeps command turns out of the summary transcript", () => {
    const transcript = transcriptForSummary([
      command("c1", "keep the API notes"),
      user("u1", "work on it"),
    ]);

    expect(transcript).toContain("work on it");
    expect(transcript).not.toContain("/compact");
    expect(transcript).not.toContain("keep the API notes");
  });

  it("ignores a command turn when the newest checkpoint is current", () => {
    const messages = [
      user("u1", "one"),
      checkpoint("c1", "## Objective\n- old summary"),
      command("c2"),
    ];

    expect(shouldCompact(messages, "")).toBe(false);
    expect(
      compactSource(messages).messages.map((message) => message.id),
    ).toEqual([]);
  });

  it("keeps command turns out of model messages", () => {
    const converted = toModelMessages([command("c1"), user("u1", "real text")]);
    const text = JSON.stringify(converted);

    expect(text).toContain("real text");
    expect(text).not.toContain("/compact");
  });

  it("does not treat a trailing command turn as new history", () => {
    const messages = [
      user("u1", "one"),
      checkpoint("c1", "## Objective\n- old summary"),
      command("c2"),
    ];

    expect(
      messagesSinceCompaction(messages)
        .filter((message) => message.metadata.custom?.command === undefined)
        .map((message) => message.id),
    ).toEqual(["c1"]);
  });

  it("clips reasoning in the summary transcript to a short gist", () => {
    const transcript = transcriptForSummary([
      assistant("a1", [
        { type: "reasoning", text: "r".repeat(5000) },
        { type: "text", text: "Answer." },
      ]),
    ]);

    expect(transcript).toContain("[thinking] rrr");
    expect(transcript).not.toContain("r".repeat(1001));
    expect(transcript.length).toBeLessThan(1200);
  });

  it("checks ancestry by walking the repository parents", () => {
    const repository: SessionRepository = {
      headId: "c",
      messages: [
        { message: { id: "a", role: "user", content: [] }, parentId: null },
        { message: { id: "b", role: "assistant", content: [] }, parentId: "a" },
        { message: { id: "c", role: "user", content: [] }, parentId: "b" },
        { message: { id: "x", role: "user", content: [] }, parentId: null },
      ],
    };

    expect(isRepositoryAncestor(repository, "c", "c")).toBe(true);
    expect(isRepositoryAncestor(repository, "a", "c")).toBe(true);
    expect(isRepositoryAncestor(repository, "b", "c")).toBe(true);
    expect(isRepositoryAncestor(repository, "x", "c")).toBe(false);
    expect(isRepositoryAncestor(repository, "missing", "c")).toBe(false);
    expect(isRepositoryAncestor(repository, "a", null)).toBe(false);
  });

  it("summarizes long transcripts in parallel but keeps chunk order", async () => {
    let active = 0;
    let maxActive = 0;
    mockGenerate.mockImplementation((async (options: {
      prompt: string;
    }) => {
      active++;
      maxActive = Math.max(maxActive, active);
      const index = Number(/chunk-(\d+)/.exec(options.prompt)![1]);
      await new Promise((resolve) => setTimeout(resolve, (4 - index) * 5));
      active--;
      return { text: `notes-${index}` };
    }) as never);

    const notes = await summarizeChunks(
      ["chunk-0", "chunk-1", "chunk-2", "chunk-3"],
      { providerId: "local", modelId: "m" },
    );

    expect(notes).toEqual(["notes-0", "notes-1", "notes-2", "notes-3"]);
    expect(mockGenerate).toHaveBeenCalledTimes(4);
    expect(maxActive).toBeGreaterThan(1);
    expect(maxActive).toBeLessThanOrEqual(3);
  });

  it("disables reasoning and caps output for background summaries", async () => {
    mockGenerate.mockResolvedValue({
      text: "## Objective\n- done",
    } as never);

    await summarizeText("conversation", {
      providerId: "local",
      modelId: "m",
    });

    expect(mockGenerate).toHaveBeenCalledOnce();
    const call = mockGenerate.mock.calls[0]![0] as unknown as {
      providerOptions: unknown;
      maxOutputTokens: number;
    };
    expect(call.providerOptions).toEqual({
      local: { reasoningEffort: "none" },
    });
    expect(call.maxOutputTokens).toBe(8192);
  });

  it("appends a detached checkpoint at the repository head", async () => {
    mockGenerate.mockResolvedValue({
      text: "## Objective\n- done",
    } as never);
    const repository: SessionRepository = {
      headId: "a1",
      messages: [
        {
          message: { ...user("u1", "hello") },
          parentId: null,
        },
        {
          message: {
            ...assistant("a1", [{ type: "text", text: "reply" }]),
            createdAt: new Date(0),
          },
          parentId: "u1",
        },
      ],
    };
    mockReadRepository.mockResolvedValue(repository);
    mockWriteRepository.mockResolvedValue(undefined);
    const aui = {
      threadListItem: { getState: () => ({ id: "other", remoteId: "other" }) },
      modelContext: { getModelContext: () => ({ config: undefined }) },
    } as never;

    const result = await compactConversation(aui, "s1");

    expect(result).toEqual({ ok: true, count: 2, changed: true });
    expect(mockWriteRepository).toHaveBeenCalledOnce();
    const written = mockWriteRepository.mock.calls[0]![1];
    expect(written.messages).toHaveLength(3);
    const appended = written.messages[2]!;
    expect(appended.parentId).toBe("a1");
    expect(written.headId).toBe(appended.message.id);
    expect(
      (appended.message.metadata as { custom: Record<string, unknown> }).custom,
    ).toMatchObject({ compacted: true, summary: "## Objective\n- done" });
  });

  it("refuses /compact in no memory mode with a visible notice", async () => {
    resetCommandRuns();
    mockReadMeta.mockReturnValue({
      id: "s1",
      agentId: "kat",
      title: "",
      createdAt: 1,
      noMemory: true,
    });
    const aui = {
      threadListItem: { getState: () => ({ id: "s1", remoteId: "s1" }) },
      thread: {
        getState: () => ({ isRunning: false, messages: [user("u1", "hi")] }),
      },
      modelContext: { getModelContext: () => ({ config: undefined }) },
      subscribe: () => () => {},
    } as never;

    const result = await compactConversation(aui, "s1");

    expect(result).toEqual({
      ok: false,
      message: i18n.t("commands.compact.noMemory"),
    });
    const t = ((key: string) => i18n.t(key)) as never;
    executeCommand(aui, t, "s1", { name: "compact", args: "" }, "u1");
    expect(getCommandRunEntry("s1")?.run).toEqual({
      name: "compact",
      phase: "notice",
      message: i18n.t("commands.compact.noMemory"),
    });
    expect(mockGenerate).not.toHaveBeenCalled();
    resetCommandRuns();
  });

  it("refuses a detached checkpoint when the captured head is off-branch", async () => {
    mockGenerate.mockResolvedValue({
      text: "## Objective\n- done",
    } as never);
    const initial: SessionRepository = {
      headId: "a1",
      messages: [
        { message: { ...user("u1", "hello") }, parentId: null },
        {
          message: {
            ...assistant("a1", [{ type: "text", text: "reply" }]),
            createdAt: new Date(0),
          },
          parentId: "u1",
        },
      ],
    };
    const switched: SessionRepository = {
      headId: "b1",
      messages: [
        { message: { ...user("u1", "hello") }, parentId: null },
        { message: { ...user("b1", "fork") }, parentId: "u1" },
      ],
    };
    mockReadRepository
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(switched);
    const aui = {
      threadListItem: { getState: () => ({ id: "other", remoteId: "other" }) },
      modelContext: { getModelContext: () => ({ config: undefined }) },
    } as never;

    const result = await compactConversation(aui, "s1");

    expect(result.ok).toBe(false);
    expect(mockWriteRepository).not.toHaveBeenCalled();
  });
});
