import { describe, expect, it } from "vitest";
import type { ThreadMessage, ToolCallMessagePart } from "@assistant-ui/react";
import {
  compactCheckpoint,
  compactSource,
  shouldCompact,
  splitTranscript,
  transcriptForSummary,
} from "./compact";
import {
  checkpointSummary,
  hasSummaryTemplate,
  messagesSinceCompaction,
  toModelMessages,
} from "./runtime";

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

  it("splits a transcript in order without losing text", () => {
    const chunks = splitTranscript("one\n\ntwo\n\nthree", 8);

    expect(chunks.join(" ")).toContain("one");
    expect(chunks.join(" ")).toContain("three");
    expect(chunks.length).toBeGreaterThan(1);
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
});
