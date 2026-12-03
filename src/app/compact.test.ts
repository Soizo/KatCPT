import { describe, expect, it } from "vitest";
import type { ThreadMessage, ToolCallMessagePart } from "@assistant-ui/react";
import { buildCompactedRepository, transcriptForSummary } from "./compact";

const user = (id: string, text: string): ThreadMessage =>
  ({
    id,
    role: "user",
    createdAt: new Date(0),
    content: [{ type: "text", text }],
    attachments: [],
    metadata: { custom: {} },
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

  it("builds a checkpoint followed by the newest two messages", () => {
    const messages = [
      user("u1", "one"),
      assistant("a1", [{ type: "text", text: "two" }]),
      user("u2", "three"),
      assistant("a2", [{ type: "text", text: "four" }]),
      user("u3", "five"),
    ];
    const { repository, summarizedCount } = buildCompactedRepository(
      messages,
      "the summary",
    );

    expect(summarizedCount).toBe(3);
    expect(repository.messages).toHaveLength(3);
    expect(repository.headId).toBe(repository.messages.at(-1)?.message.id);

    const [kept1, kept2, checkpoint] = repository.messages;
    expect(kept1.parentId).toBeNull();
    expect(kept1.message.id).not.toBe("a2");
    expect(kept1.message.role).toBe("assistant");
    expect(JSON.stringify(kept1.message.content)).toContain("four");
    expect(kept2.parentId).toBe(kept1.message.id);
    expect(kept2.message.id).not.toBe("u3");
    expect(kept2.message.role).toBe("user");
    expect(JSON.stringify(kept2.message.content)).toContain("five");

    expect(checkpoint.parentId).toBe(kept2.message.id);
    expect(checkpoint.message.id).toBe(repository.headId);
    expect(checkpoint.message.role).toBe("user");
    expect(checkpoint.message.metadata.custom).toMatchObject({
      compacted: true,
    });
    expect(JSON.stringify(checkpoint.message.content)).toContain(
      "Earlier conversation summary (compacted):",
    );
  });
});
