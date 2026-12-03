import { describe, expect, it } from "vitest";
import type { ThreadMessage, ToolCallMessagePart } from "@assistant-ui/react";
import { compactCheckpoint, transcriptForSummary } from "./compact";
import {
  COMPACTION_PREAMBLE,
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

  it("frames the checkpoint with the continuation preamble for the model", () => {
    const converted = toModelMessages([checkpoint("c1", "the summary")]);
    const text = JSON.stringify(converted);

    expect(text).toContain(COMPACTION_PREAMBLE);
    expect(text).toContain("Summary:\\nthe summary");
    expect(converted[0]?.role).toBe("user");
  });

  it("starts model history at the newest checkpoint", () => {
    const messages = [
      user("u1", "one"),
      assistant("a1", [{ type: "text", text: "two" }]),
      checkpoint("c1", "old summary"),
      user("u2", "three"),
      checkpoint("c2", "new summary"),
      user("u3", "four"),
    ];

    expect(
      messagesSinceCompaction(messages).map((message) => message.id),
    ).toEqual(["c2", "u3"]);
  });
});
