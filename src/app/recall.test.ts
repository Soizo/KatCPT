import type { ThreadMessage } from "@assistant-ui/react";
import { describe, expect, it } from "vitest";
import { recallText, recallTool, type RecallArgs } from "./recall";

const message = (
  id: string,
  role: "user" | "assistant",
  content: ThreadMessage["content"],
): ThreadMessage =>
  ({
    id,
    role,
    createdAt: new Date(0),
    content,
    attachments: [],
    metadata: { custom: {} },
  }) as unknown as ThreadMessage;

// The tool wrapper's execute takes the tool input and returns our plain
// object; this keeps the calls terse without importing the SDK's tool types.
const run = async (messages: ThreadMessage[], args: RecallArgs) =>
  (
    recallTool(messages) as unknown as {
      execute: (input: RecallArgs) => unknown;
    }
  ).execute(args) as
    | { action: "search"; matches: { id: string; snippet: string }[] }
    | {
        action: "read";
        content: string;
        chars: number;
        nextOffset?: number;
      }
    | { error: string };

describe("conversation recall", () => {
  const messages = [
    message("u1", "user", [{ type: "text", text: "start" }]),
    message("a1", "assistant", [
      { type: "reasoning", text: "the lizard detail" },
      { type: "text", text: "我天天喝蜥蜴人的血。" },
    ]),
    message("u2", "user", [{ type: "text", text: "a".repeat(500) }]),
  ];

  it("finds a match in text and reasoning", async () => {
    const result = await run(messages, {
      action: "search",
      query: "蜥蜴人",
    });
    expect("matches" in result && result.matches[0]?.id).toBe("a1");
  });

  it("reads a full message in chunks", async () => {
    const first = await run(messages, {
      action: "read",
      id: "u2",
      limit: 200,
    });
    if (!("content" in first)) throw new Error("expected a read result");
    expect(first.nextOffset).toBe(200);

    const whole = recallText(messages[2]);
    expect(first.content).toBe(whole.slice(0, 200));

    const second = await run(messages, {
      action: "read",
      id: "u2",
      offset: first.nextOffset,
      limit: 400,
    });
    if (!("content" in second)) throw new Error("expected a read result");
    expect(first.content + second.content).toBe(whole);
  });

  it("reports an unknown id", async () => {
    const result = await run(messages, { action: "read", id: "missing" });
    expect("error" in result && result.error).toContain("missing");
  });
});
