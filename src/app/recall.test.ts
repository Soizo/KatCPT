import type { ThreadMessage } from "@assistant-ui/react";
import { describe, expect, it } from "vitest";
import { recallText, recallTool, type RecallArgs } from "./recall";

const message = (
  id: string,
  role: "user" | "assistant",
  content: ThreadMessage["content"],
  attachments: unknown[] = [],
): ThreadMessage =>
  ({
    id,
    role,
    createdAt: new Date(0),
    content,
    attachments,
    metadata: { custom: {} },
  }) as unknown as ThreadMessage;

const checkpoint = (id = "cp"): ThreadMessage =>
  ({
    ...message(id, "user", [{ type: "text", text: "summary" }]),
    metadata: { custom: { compacted: true, summary: "summary" } },
  }) as unknown as ThreadMessage;

const attachment = (id: string, name: string, content: unknown[]) => ({
  id,
  type: "image",
  name,
  contentType: "image/png",
  status: { type: "complete" },
  content,
});

// The tool wrapper's execute takes the tool input and returns our plain
// object; this keeps the calls terse without importing the SDK's tool types.
const run = async (
  messages: ThreadMessage[],
  args: RecallArgs,
  pinned?: ReadonlySet<string>,
) =>
  (
    recallTool(messages, pinned) as unknown as {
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
  const compacted = [
    message("u1", "user", [{ type: "text", text: "start" }]),
    message("a1", "assistant", [
      { type: "reasoning", text: "the lizard detail" },
      { type: "text", text: "我天天喝蜥蜴人的血。" },
    ]),
    message("u2", "user", [{ type: "text", text: "a".repeat(500) }]),
    checkpoint("cp"),
    message("u3", "user", [{ type: "text", text: "still in context" }]),
  ];

  it("finds a match in compacted text and reasoning only", async () => {
    const found = await run(compacted, {
      action: "search",
      query: "蜥蜴人",
    });
    expect("matches" in found && found.matches[0]?.id).toBe("a1");
    const inContext = await run(compacted, {
      action: "search",
      query: "still",
    });
    expect("matches" in inContext && inContext.matches).toEqual([]);
  });

  it("defaults search to 6 matches and clamps a larger limit to 50", async () => {
    const many = [
      ...Array.from({ length: 60 }, (_, index) =>
        message(`m${index}`, "user", [
          { type: "text", text: `needle ${index}` },
        ]),
      ),
      checkpoint(),
    ];
    const capped = await run(many, {
      action: "search",
      query: "needle",
      limit: 100,
    });
    expect("matches" in capped && capped.matches).toHaveLength(50);
    const defaulted = await run(many, { action: "search", query: "needle" });
    expect("matches" in defaulted && defaulted.matches).toHaveLength(6);
  });

  it("reads a compacted message in chunks and rejects in-context ones", async () => {
    const first = await run(compacted, {
      action: "read",
      id: "u2",
      limit: 200,
    });
    if (!("content" in first)) throw new Error("expected a read result");
    expect(first.nextOffset).toBe(200);

    const whole = recallText(compacted[2]);
    expect(first.content).toBe(whole.slice(0, 200));

    const second = await run(compacted, {
      action: "read",
      id: "u2",
      offset: first.nextOffset,
      limit: 400,
    });
    if (!("content" in second)) throw new Error("expected a read result");
    expect(first.content + second.content).toBe(whole);

    const live = await run(compacted, { action: "read", id: "u3" });
    expect(live).toMatchObject({ error: expect.stringContaining("u3") });
  });

  it("recalls only expired attachments, not the turn's in-context text", async () => {
    const messages = [
      checkpoint(),
      message(
        "old",
        "user",
        [{ type: "text", text: "in-context user text" }],
        [
          attachment("att-notes", "notes.txt", [
            { type: "text", text: "secret attachment body" },
          ]),
          attachment("att-cat", "cat.png", [
            { type: "image", image: "data:image/png;base64,AQID" },
          ]),
        ],
      ),
      message("a1", "assistant", [{ type: "text", text: "ok" }]),
      message("u2", "user", [{ type: "text", text: "second" }]),
      message("a2", "assistant", [{ type: "text", text: "ok" }]),
      message("u3", "user", [{ type: "text", text: "third" }], [
        attachment("att-new", "new.png", [
          { type: "image", image: "data:image/png;base64,BAUG" },
        ]),
      ]),
    ];

    const secret = await run(messages, {
      action: "search",
      query: "secret",
    });
    expect("matches" in secret && secret.matches.map((m) => m.id)).toEqual([
      "old",
    ]);
    const image = await run(messages, { action: "search", query: "cat.png" });
    expect("matches" in image && image.matches[0]?.id).toBe("old");
    const read = await run(messages, { action: "read", id: "old" });
    if (!("content" in read)) throw new Error("expected a read result");
    expect(read.content).toContain("secret attachment body");
    expect(read.content).not.toContain("in-context user text");

    const text = await run(messages, {
      action: "search",
      query: "in-context user text",
    });
    expect("matches" in text && text.matches).toEqual([]);
    const kept = await run(messages, {
      action: "search",
      query: "new.png",
    });
    expect("matches" in kept && kept.matches).toEqual([]);
    const keptRead = await run(messages, { action: "read", id: "u3" });
    expect(keptRead).toMatchObject({
      error: expect.stringContaining("context"),
    });
  });

  it("does not recall pinned attachments that skipped the diet", async () => {
    const messages = [
      checkpoint(),
      message("old", "user", [{ type: "text", text: "first" }], [
        attachment("att-pinned", "pinned.txt", [
          { type: "text", text: "pinned secret" },
        ]),
      ]),
      message("a1", "assistant", [{ type: "text", text: "ok" }]),
      message("u2", "user", [{ type: "text", text: "second" }]),
      message("a2", "assistant", [{ type: "text", text: "ok" }]),
      message("u3", "user", [{ type: "text", text: "third" }]),
    ];
    const found = await run(
      messages,
      { action: "search", query: "pinned secret" },
      new Set(["att-pinned"]),
    );
    expect("matches" in found && found.matches).toEqual([]);
    const read = await run(
      messages,
      { action: "read", id: "old" },
      new Set(["att-pinned"]),
    );
    expect(read).toMatchObject({ error: expect.stringContaining("context") });
  });
});
