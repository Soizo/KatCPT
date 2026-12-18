import type { ThreadMessage } from "@assistant-ui/react";
import { describe, expect, it } from "vitest";
import {
  recallText,
  recallTool,
  type RecallArgs,
  type RecallResult,
} from "./recall";

const at = (day: number, hour = 0, minute = 0, second = 0): Date =>
  new Date(2026, 0, day, hour, minute, second);

const message = (
  id: string,
  role: "user" | "assistant",
  content: ThreadMessage["content"],
  attachments: unknown[] = [],
  createdAt = new Date(0),
): ThreadMessage =>
  ({
    id,
    role,
    createdAt,
    content,
    attachments,
    metadata: { custom: {} },
  }) as unknown as ThreadMessage;

const checkpoint = (id = "cp", createdAt = new Date(0)): ThreadMessage =>
  ({
    ...message(id, "user", [{ type: "text", text: "summary" }], [], createdAt),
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
  ).execute(args) as RecallResult;

describe("conversation recall scope", () => {
  it("recalls pre-checkpoint messages and rejects in-context reads", async () => {
    const messages = [
      message(
        "old-u",
        "user",
        [{ type: "text", text: "ancient needle" }],
        [],
        at(1),
      ),
      message(
        "old-a",
        "assistant",
        [{ type: "text", text: "old answer needle" }],
        [],
        at(1, 0, 1),
      ),
      checkpoint("cp", at(2)),
      message(
        "live-u",
        "user",
        [{ type: "text", text: "live needle" }],
        [],
        at(2, 0, 1),
      ),
    ];

    const found = await run(messages, { action: "search", query: "needle" });
    if (!("matches" in found)) throw new Error("expected a search result");
    expect(found.matches.map((match) => match.id).sort()).toEqual([
      "old-a",
      "old-u",
    ]);
    expect(found.total).toBe(2);

    const liveSearch = await run(messages, {
      action: "search",
      query: "live",
    });
    if (!("matches" in liveSearch)) throw new Error("expected a search result");
    expect(liveSearch.matches).toEqual([]);
    expect(liveSearch.total).toBe(0);

    const oldRead = await run(messages, { action: "read", id: "old-a" });
    if (!("content" in oldRead)) throw new Error("expected a read result");
    expect(oldRead.content).toBe("old answer needle");
    expect(oldRead.chars).toBe("old answer needle".length);

    const liveRead = await run(messages, { action: "read", id: "live-u" });
    expect(liveRead).toMatchObject({
      error: expect.stringContaining("live-u"),
    });
    expect(liveRead).toMatchObject({
      error: expect.stringContaining("context"),
    });
  });

  it("recalls only expired non-pinned attachment contents outside the full-media window", async () => {
    const messages = [
      checkpoint("cp", at(1)),
      message(
        "u1",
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
        at(2),
      ),
      message(
        "u2",
        "user",
        [{ type: "text", text: "second turn text" }],
        [
          attachment("att-mid", "mid.txt", [
            { type: "text", text: "middle expired body" },
          ]),
        ],
        at(3),
      ),
      message(
        "u3",
        "user",
        [{ type: "text", text: "third turn text" }],
        [
          attachment("att-third", "third.txt", [
            { type: "text", text: "third still full body" },
          ]),
        ],
        at(4),
      ),
      message(
        "u4",
        "user",
        [{ type: "text", text: "fourth turn text" }],
        [
          attachment("att-fourth", "fourth.txt", [
            { type: "text", text: "fourth still full body" },
          ]),
        ],
        at(5),
      ),
    ];

    const secret = await run(messages, { action: "search", query: "secret" });
    if (!("matches" in secret)) throw new Error("expected a search result");
    expect(secret.matches.map((match) => match.id)).toEqual(["u1"]);
    expect(secret.total).toBe(1);

    const middle = await run(messages, {
      action: "search",
      query: "middle expired",
    });
    if (!("matches" in middle)) throw new Error("expected a search result");
    expect(middle.matches.map((match) => match.id)).toEqual(["u2"]);

    const image = await run(messages, { action: "search", query: "cat.png" });
    if (!("matches" in image)) throw new Error("expected a search result");
    expect(image.matches[0]?.id).toBe("u1");

    const inContextText = await run(messages, {
      action: "search",
      query: "in-context user text",
    });
    if (!("matches" in inContextText))
      throw new Error("expected a search result");
    expect(inContextText.matches).toEqual([]);

    for (const query of ["third", "fourth"]) {
      const fullMedia = await run(messages, { action: "search", query });
      if (!("matches" in fullMedia))
        throw new Error("expected a search result");
      expect(fullMedia.matches, query).toEqual([]);
    }

    const read = await run(messages, { action: "read", id: "u1" });
    if (!("content" in read)) throw new Error("expected a read result");
    expect(read.content).toContain("secret attachment body");
    expect(read.content).toContain("[attachment cat.png]");
    expect(read.content).not.toContain("in-context user text");

    const keptRead = await run(messages, { action: "read", id: "u3" });
    expect(keptRead).toMatchObject({
      error: expect.stringContaining("context"),
    });
  });

  it("excludes pinned attachments from the expired set", async () => {
    const messages = [
      checkpoint("cp", at(1)),
      message(
        "old",
        "user",
        [{ type: "text", text: "first" }],
        [
          attachment("att-pinned", "pinned.txt", [
            { type: "text", text: "pinned secret" },
          ]),
        ],
        at(2),
      ),
      message("u2", "user", [{ type: "text", text: "second" }], [], at(3)),
      message("u3", "user", [{ type: "text", text: "third" }], [], at(4)),
    ];

    const unpinned = await run(messages, {
      action: "search",
      query: "pinned secret",
    });
    if (!("matches" in unpinned)) throw new Error("expected a search result");
    expect(unpinned.matches.map((match) => match.id)).toEqual(["old"]);

    const pinned = new Set(["att-pinned"]);
    const hidden = await run(
      messages,
      { action: "search", query: "pinned secret" },
      pinned,
    );
    if (!("matches" in hidden)) throw new Error("expected a search result");
    expect(hidden.matches).toEqual([]);

    const read = await run(messages, { action: "read", id: "old" }, pinned);
    expect(read).toMatchObject({
      error: expect.stringContaining("context"),
    });
  });
});

describe("recall content shaping", () => {
  it("drops reasoning, tool payloads and nested recall results", async () => {
    const richArgs = { path: "p".repeat(200) };
    const richResult = { secret: "PAYLOAD_TOKEN" };
    const errorResult = { message: "ERROR_TOKEN" };
    const rich = message("a-rich", "assistant", [
      { type: "reasoning", text: "private reasoning token" },
      { type: "text", text: "visible answer" },
      {
        type: "tool-call",
        toolName: "read_file",
        args: richArgs,
        result: richResult,
      },
      {
        type: "tool-call",
        toolName: "explode",
        args: { q: "x" },
        result: errorResult,
        isError: true,
      },
      {
        type: "tool-call",
        toolName: "recall",
        args: { action: "search", query: "NESTED_TOKEN" },
        result: { matches: [{ snippet: "NESTED_TOKEN" }] },
      },
    ] as unknown as ThreadMessage["content"]);

    const rendered = recallText(rich);
    expect(rendered).toContain("visible answer");
    for (const hidden of [
      "private reasoning token",
      "PAYLOAD_TOKEN",
      "ERROR_TOKEN",
      "NESTED_TOKEN",
      "[tool recall]",
    ])
      expect(rendered).not.toContain(hidden);

    const longArgs = JSON.stringify(richArgs);
    expect(rendered).toContain(
      `[tool read_file] ${longArgs.slice(0, 120)}…\n[result: ${JSON.stringify(richResult).length} chars]`,
    );
    expect(rendered).toContain(
      `[tool explode] {"q":"x"}\n[error: ${JSON.stringify(errorResult).length} chars]`,
    );

    const messages = [rich, checkpoint("cp", at(1))];
    for (const query of [
      "private reasoning",
      "PAYLOAD_TOKEN",
      "ERROR_TOKEN",
      "NESTED_TOKEN",
    ]) {
      const found = await run(messages, { action: "search", query });
      if (!("matches" in found)) throw new Error("expected a search result");
      expect(found.matches, query).toEqual([]);
    }

    const visible = await run(messages, {
      action: "search",
      query: "visible",
    });
    if (!("matches" in visible)) throw new Error("expected a search result");
    expect(visible.matches.map((match) => match.id)).toEqual(["a-rich"]);

    const read = await run(messages, { action: "read", id: "a-rich" });
    if (!("content" in read)) throw new Error("expected a read result");
    expect(read.content).toBe(rendered);
    expect(read.content).not.toContain("PAYLOAD_TOKEN");
  });
});

describe("recall matching", () => {
  it("prefers a whole-word entry over a substring-only entry", async () => {
    const messages = [
      message(
        "whole",
        "user",
        [{ type: "text", text: "we planned a migrat here" }],
        [],
        at(1),
      ),
      message(
        "sub",
        "user",
        [{ type: "text", text: "database migration notes" }],
        [],
        at(1, 0, 1),
      ),
      checkpoint("cp", at(2)),
    ];

    const found = await run(messages, { action: "search", query: "migrat" });
    if (!("matches" in found)) throw new Error("expected a search result");
    expect(found.matches.map((match) => match.id)).toEqual(["whole"]);
    expect(found.total).toBe(1);
  });

  it("falls back to substring matching and ignores case when no whole word exists", async () => {
    const messages = [
      message(
        "sub",
        "user",
        [{ type: "text", text: "database migration notes" }],
        [],
        at(1),
      ),
      checkpoint("cp", at(2)),
    ];

    const found = await run(messages, { action: "search", query: "MIGRAT" });
    if (!("matches" in found)) throw new Error("expected a search result");
    expect(found.matches.map((match) => match.id)).toEqual(["sub"]);
    expect(found.matches[0]?.matchOffset).toBe("database ".length);
  });

  it("matches CJK terms as substrings", async () => {
    const messages = [
      message(
        "cjk",
        "user",
        [{ type: "text", text: "我天天喝蜥蜴人的血。" }],
        [],
        at(1),
      ),
      checkpoint("cp", at(2)),
    ];

    const found = await run(messages, { action: "search", query: "蜥蜴人" });
    if (!("matches" in found)) throw new Error("expected a search result");
    expect(found.matches.map((match) => match.id)).toEqual(["cjk"]);
    expect(found.matches[0]?.matchOffset).toBe("我天天喝".length);
  });

  it("prefers the all-terms pool over partial-term matches", async () => {
    const messages = [
      message(
        "both",
        "user",
        [{ type: "text", text: "alpha beta" }],
        [],
        at(1),
      ),
      message(
        "partial",
        "user",
        [{ type: "text", text: "alpha only" }],
        [],
        at(1, 0, 1),
      ),
      checkpoint("cp", at(2)),
    ];

    const full = await run(messages, { action: "search", query: "alpha beta" });
    if (!("matches" in full)) throw new Error("expected a search result");
    expect(full.matches.map((match) => match.id)).toEqual(["both"]);
    expect(full.total).toBe(1);

    const partialOnly = await run(messages, {
      action: "search",
      query: "alpha missing",
    });
    if (!("matches" in partialOnly))
      throw new Error("expected a search result");
    expect(partialOnly.matches.map((match) => match.id).sort()).toEqual([
      "both",
      "partial",
    ]);
    expect(partialOnly.total).toBe(2);
  });

  it("length-normalizes hit density so one short hit beats two hits in a long entry", async () => {
    const longText = `needle ${"x".repeat(9979)} needle`;
    const messages = [
      message(
        "short",
        "user",
        [{ type: "text", text: "needle here" }],
        [],
        at(1),
      ),
      message(
        "long",
        "user",
        [{ type: "text", text: longText }],
        [],
        at(1, 0, 1),
      ),
      checkpoint("cp", at(2)),
    ];

    const found = await run(messages, { action: "search", query: "needle" });
    if (!("matches" in found)) throw new Error("expected a search result");
    expect(found.matches.map((match) => match.id)).toEqual(["short", "long"]);
  });

  it("ranks distinct term coverage above repeated hits", async () => {
    const longText = `alpha ${"x".repeat(4980)} beta ${"y".repeat(5000)}`;
    const messages = [
      message(
        "repeated",
        "user",
        [{ type: "text", text: "alpha ".repeat(10) }],
        [],
        at(1),
      ),
      message(
        "coverage",
        "user",
        [{ type: "text", text: longText }],
        [],
        at(1, 0, 1),
      ),
      checkpoint("cp", at(2)),
    ];

    const found = await run(messages, {
      action: "search",
      query: "alpha beta gamma",
    });
    if (!("matches" in found)) throw new Error("expected a search result");
    expect(found.matches.map((match) => match.id)).toEqual([
      "coverage",
      "repeated",
    ]);
  });
});

describe("recall search", () => {
  it("supports date-only filtering on local whole days and role", async () => {
    const messages = [
      message(
        "before",
        "user",
        [{ type: "text", text: "before" }],
        [],
        at(14, 23, 59, 59),
      ),
      message(
        "start",
        "user",
        [{ type: "text", text: "start" }],
        [],
        at(15, 0, 0, 0),
      ),
      message(
        "mid-a",
        "assistant",
        [{ type: "text", text: "mid-a" }],
        [],
        at(15, 10, 30),
      ),
      message(
        "mid-u",
        "user",
        [{ type: "text", text: "mid-u" }],
        [],
        at(15, 11, 0),
      ),
      message(
        "end",
        "assistant",
        [{ type: "text", text: "end" }],
        [],
        at(15, 23, 59, 59),
      ),
      message(
        "after",
        "user",
        [{ type: "text", text: "after" }],
        [],
        at(16, 0, 0, 0),
      ),
      checkpoint("cp", at(17)),
    ];

    const day = await run(messages, {
      action: "search",
      dateStart: "2026-01-15",
      dateEnd: "2026-01-15",
      orderBy: "date_asc",
    });
    if (!("matches" in day)) throw new Error("expected a search result");
    expect(day.matches.map((match) => match.id)).toEqual([
      "start",
      "mid-a",
      "mid-u",
      "end",
    ]);
    expect(day.matches[0]?.localTime).toBe("2026-01-15 00:00");
    expect(day.total).toBe(4);

    const assistants = await run(messages, {
      action: "search",
      dateStart: "2026-01-15",
      dateEnd: "2026-01-15",
      role: "assistant",
      orderBy: "date_asc",
    });
    if (!("matches" in assistants)) throw new Error("expected a search result");
    expect(assistants.matches.map((match) => match.id)).toEqual([
      "mid-a",
      "end",
    ]);
    expect(
      assistants.matches.every((match) => match.role === "assistant"),
    ).toBe(true);
    expect(assistants.total).toBe(2);
  });

  it("treats minute bounds as the whole local minute", async () => {
    const messages = [
      message(
        "too-early",
        "user",
        [{ type: "text", text: "too-early" }],
        [],
        at(15, 10, 29, 59),
      ),
      message(
        "minute-start",
        "user",
        [{ type: "text", text: "minute-start" }],
        [],
        at(15, 10, 30, 0),
      ),
      message(
        "minute-end",
        "user",
        [{ type: "text", text: "minute-end" }],
        [],
        at(15, 10, 30, 59),
      ),
      message(
        "too-late",
        "user",
        [{ type: "text", text: "too-late" }],
        [],
        at(15, 10, 31, 0),
      ),
      checkpoint("cp", at(16)),
    ];

    const found = await run(messages, {
      action: "search",
      dateStart: "2026-01-15T10:30",
      dateEnd: "2026-01-15T10:30",
      orderBy: "date_asc",
    });
    if (!("matches" in found)) throw new Error("expected a search result");
    expect(found.matches.map((match) => match.id)).toEqual([
      "minute-start",
      "minute-end",
    ]);
    expect(found.total).toBe(2);
  });

  it("rejects invalid dates and a missing query and date range", async () => {
    const messages = [
      message("m", "user", [{ type: "text", text: "alpha" }]),
      checkpoint(),
    ];

    expect(
      await run(messages, {
        action: "search",
        query: "alpha",
        dateStart: "2026/01/15",
      }),
    ).toMatchObject({ error: expect.stringContaining("Invalid dateStart") });
    expect(
      await run(messages, {
        action: "search",
        query: "alpha",
        dateEnd: "not-a-date",
      }),
    ).toMatchObject({ error: expect.stringContaining("Invalid dateEnd") });
    expect(await run(messages, { action: "search" })).toMatchObject({
      error: expect.stringContaining("needs a query or a date range"),
    });
  });

  it("orders by date ascending and descending", async () => {
    const messages = [
      message(
        "t1",
        "user",
        [{ type: "text", text: "needle one" }],
        [],
        at(15, 9, 0),
      ),
      message(
        "t2",
        "user",
        [{ type: "text", text: "needle two" }],
        [],
        at(15, 10, 0),
      ),
      message(
        "t3",
        "user",
        [{ type: "text", text: "needle three" }],
        [],
        at(15, 11, 0),
      ),
      checkpoint("cp", at(16)),
    ];

    const asc = await run(messages, {
      action: "search",
      query: "needle",
      orderBy: "date_asc",
    });
    if (!("matches" in asc)) throw new Error("expected a search result");
    expect(asc.matches.map((match) => match.id)).toEqual(["t1", "t2", "t3"]);

    const desc = await run(messages, {
      action: "search",
      query: "needle",
      orderBy: "date_desc",
    });
    if (!("matches" in desc)) throw new Error("expected a search result");
    expect(desc.matches.map((match) => match.id)).toEqual(["t3", "t2", "t1"]);
  });

  it("paginates rows while reporting the full total", async () => {
    const messages = [
      ...Array.from({ length: 5 }, (_, index) =>
        message(
          `m${index + 1}`,
          "user",
          [{ type: "text", text: `needle ${index + 1}` }],
          [],
          at(15, 9, index),
        ),
      ),
      checkpoint("cp", at(16)),
    ];

    const page0 = await run(messages, {
      action: "search",
      query: "needle",
      orderBy: "date_asc",
      limit: 2,
      page: 0,
    });
    if (!("matches" in page0)) throw new Error("expected a search result");
    expect(page0.matches.map((match) => match.id)).toEqual(["m1", "m2"]);
    expect(page0.total).toBe(5);

    const page1 = await run(messages, {
      action: "search",
      query: "needle",
      orderBy: "date_asc",
      limit: 2,
      page: 1,
    });
    if (!("matches" in page1)) throw new Error("expected a search result");
    expect(page1.matches.map((match) => match.id)).toEqual(["m3", "m4"]);
    expect(page1.total).toBe(5);

    const page2 = await run(messages, {
      action: "search",
      query: "needle",
      orderBy: "date_asc",
      limit: 2,
      page: 2,
    });
    if (!("matches" in page2)) throw new Error("expected a search result");
    expect(page2.matches.map((match) => match.id)).toEqual(["m5"]);
    expect(page2.total).toBe(5);

    const empty = await run(messages, {
      action: "search",
      query: "needle",
      limit: 2,
      page: 3,
    });
    if (!("matches" in empty)) throw new Error("expected a search result");
    expect(empty.matches).toEqual([]);
    expect(empty.total).toBe(5);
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
    if (!("matches" in capped)) throw new Error("expected a search result");
    expect(capped.matches).toHaveLength(50);
    expect(capped.total).toBe(60);
    const defaulted = await run(many, { action: "search", query: "needle" });
    if (!("matches" in defaulted)) throw new Error("expected a search result");
    expect(defaulted.matches).toHaveLength(6);
    expect(defaulted.total).toBe(60);
  });

  it("points matchOffset at the first match so read can jump there", async () => {
    const body = "prefix alpha middle beta end";
    const messages = [
      message("hit", "user", [{ type: "text", text: body }], [], at(15, 9)),
      checkpoint("cp", at(16)),
    ];

    const found = await run(messages, {
      action: "search",
      query: "beta alpha",
    });
    if (!("matches" in found)) throw new Error("expected a search result");
    const match = found.matches[0];
    if (!match || match.matchOffset === undefined)
      throw new Error("expected a match offset");
    expect(match.id).toBe("hit");
    expect(match.matchOffset).toBe(body.indexOf("alpha"));

    const read = await run(messages, {
      action: "read",
      id: "hit",
      offset: match.matchOffset,
    });
    if (!("content" in read)) throw new Error("expected a read result");
    expect(read.offset).toBe(body.indexOf("alpha"));
    expect(read.content.startsWith("alpha middle beta end")).toBe(true);
  });
});

describe("recall timeline", () => {
  const timelineMessages = [
    message("e1", "user", [{ type: "text", text: "one" }], [], at(15, 10, 0)),
    message(
      "e2",
      "assistant",
      [{ type: "text", text: "two" }],
      [],
      at(15, 10, 10),
    ),
    message(
      "e3",
      "user",
      [{ type: "text", text: "three" }],
      [],
      at(15, 10, 20),
    ),
    message(
      "e4",
      "assistant",
      [{ type: "text", text: "four" }],
      [],
      at(15, 10, 30),
    ),
    message("e5", "user", [{ type: "text", text: "five" }], [], at(15, 10, 40)),
    message(
      "e6",
      "assistant",
      [{ type: "text", text: "six" }],
      [],
      at(15, 10, 50),
    ),
    message("e7", "user", [{ type: "text", text: "seven" }], [], at(15, 11, 0)),
    checkpoint("cp", at(16)),
  ];

  it("returns chronological windows for first and last positions", async () => {
    const first = await run(timelineMessages, {
      action: "timeline",
      position: "first",
      limit: 3,
      orderBy: "date_desc",
    });
    if (!("entries" in first)) throw new Error("expected a timeline result");
    expect(first.entries.map((entry) => entry.id)).toEqual(["e1", "e2", "e3"]);
    expect(first.total).toBe(7);

    const last = await run(timelineMessages, {
      action: "timeline",
      position: "last",
      limit: 3,
      orderBy: "date_desc",
    });
    if (!("entries" in last)) throw new Error("expected a timeline result");
    expect(last.entries.map((entry) => entry.id)).toEqual(["e5", "e6", "e7"]);
    expect(last.total).toBe(7);
  });

  it("centers a message-id anchor using depthBefore and depthAfter", async () => {
    const found = await run(timelineMessages, {
      action: "timeline",
      anchor: "e4",
      depthBefore: 1,
      depthAfter: 2,
    });
    if (!("entries" in found)) throw new Error("expected a timeline result");
    expect(found.entries.map((entry) => entry.id)).toEqual([
      "e3",
      "e4",
      "e5",
      "e6",
    ]);
    expect(found.total).toBe(7);
  });

  it("centers a time anchor on the first entry not earlier than it", async () => {
    const found = await run(timelineMessages, {
      action: "timeline",
      anchor: "2026-01-15T10:15",
      depthBefore: 1,
      depthAfter: 1,
    });
    if (!("entries" in found)) throw new Error("expected a timeline result");
    expect(found.entries.map((entry) => entry.id)).toEqual(["e2", "e3", "e4"]);
    expect(found.total).toBe(7);
  });

  it("paginates a date range chronologically", async () => {
    const page0 = await run(timelineMessages, {
      action: "timeline",
      dateStart: "2026-01-15T10:10",
      dateEnd: "2026-01-15T10:50",
      limit: 2,
      page: 0,
    });
    if (!("entries" in page0)) throw new Error("expected a timeline result");
    expect(page0.entries.map((entry) => entry.id)).toEqual(["e2", "e3"]);
    expect(page0.total).toBe(5);

    const page1 = await run(timelineMessages, {
      action: "timeline",
      dateStart: "2026-01-15T10:10",
      dateEnd: "2026-01-15T10:50",
      limit: 2,
      page: 1,
    });
    if (!("entries" in page1)) throw new Error("expected a timeline result");
    expect(page1.entries.map((entry) => entry.id)).toEqual(["e4", "e5"]);
    expect(page1.total).toBe(5);

    const page2 = await run(timelineMessages, {
      action: "timeline",
      dateStart: "2026-01-15T10:10",
      dateEnd: "2026-01-15T10:50",
      limit: 2,
      page: 2,
    });
    if (!("entries" in page2)) throw new Error("expected a timeline result");
    expect(page2.entries.map((entry) => entry.id)).toEqual(["e6"]);
    expect(page2.total).toBe(5);
  });

  it("rejects a timeline without a selector and an invalid anchor", async () => {
    expect(await run(timelineMessages, { action: "timeline" })).toMatchObject({
      error: expect.stringContaining("needs position"),
    });
    expect(
      await run(timelineMessages, {
        action: "timeline",
        anchor: "unknown-anchor",
      }),
    ).toMatchObject({ error: expect.stringContaining("Invalid anchor") });
  });
});

describe("recall read", () => {
  it("defaults to 2000 characters and clamps limits to 200-4000", async () => {
    const body = "0123456789".repeat(1000);
    const messages = [
      message("long", "user", [{ type: "text", text: body }], [], at(15, 9)),
      checkpoint("cp", at(16)),
    ];

    const byDefault = await run(messages, { action: "read", id: "long" });
    if (!("content" in byDefault)) throw new Error("expected a read result");
    expect(byDefault.offset).toBe(0);
    expect(byDefault.chars).toBe(10_000);
    expect(byDefault.content).toBe(body.slice(0, 2000));
    expect(byDefault.nextOffset).toBe(2000);

    const capped = await run(messages, {
      action: "read",
      id: "long",
      limit: 10_000,
    });
    if (!("content" in capped)) throw new Error("expected a read result");
    expect(capped.content).toBe(body.slice(0, 4000));
    expect(capped.nextOffset).toBe(4000);

    const floored = await run(messages, {
      action: "read",
      id: "long",
      limit: 50,
    });
    if (!("content" in floored)) throw new Error("expected a read result");
    expect(floored.content).toBe(body.slice(0, 200));
    expect(floored.nextOffset).toBe(200);

    const tail = await run(messages, {
      action: "read",
      id: "long",
      offset: 8000,
      limit: 4000,
    });
    if (!("content" in tail)) throw new Error("expected a read result");
    expect(tail.content).toBe(body.slice(8000));
    expect(tail.nextOffset).toBeUndefined();
  });

  it("links chunks through nextOffset to reconstruct the complete text", async () => {
    const body = "abcdefghij".repeat(450);
    const messages = [
      message("page", "user", [{ type: "text", text: body }], [], at(15, 9)),
      checkpoint("cp", at(16)),
    ];

    let offset = 0;
    let collected = "";
    const starts: number[] = [];
    const chunks: string[] = [];
    for (let index = 0; index < 10; index++) {
      const read = await run(messages, {
        action: "read",
        id: "page",
        offset,
        limit: 2000,
      });
      if (!("content" in read)) throw new Error("expected a read result");
      expect(read.offset).toBe(offset);
      expect(read.chars).toBe(4500);
      starts.push(offset);
      chunks.push(read.content);
      collected += read.content;
      if (read.nextOffset === undefined) break;
      expect(read.nextOffset).toBe(offset + read.content.length);
      offset = read.nextOffset;
    }
    expect(chunks.map((chunk) => chunk.length)).toEqual([2000, 2000, 500]);
    expect(starts).toEqual([0, 2000, 4000]);
    expect(collected).toBe(body);
  });

  it("clamps out-of-range offsets", async () => {
    const body = "x".repeat(500);
    const messages = [
      message("clamped", "user", [{ type: "text", text: body }], [], at(15, 9)),
      checkpoint("cp", at(16)),
    ];

    const below = await run(messages, {
      action: "read",
      id: "clamped",
      offset: -50,
      limit: 200,
    });
    if (!("content" in below)) throw new Error("expected a read result");
    expect(below.offset).toBe(0);
    expect(below.content).toBe(body.slice(0, 200));

    const above = await run(messages, {
      action: "read",
      id: "clamped",
      offset: 99_999,
    });
    if (!("content" in above)) throw new Error("expected a read result");
    expect(above.offset).toBe(500);
    expect(above.chars).toBe(500);
    expect(above.content).toBe("");
    expect(above.nextOffset).toBeUndefined();
  });

  it("rejects unknown and missing ids", async () => {
    const messages = [
      message("known", "user", [{ type: "text", text: "hello" }]),
      checkpoint(),
    ];

    expect(
      await run(messages, { action: "read", id: "missing" }),
    ).toMatchObject({
      error: expect.stringContaining("No message with id missing"),
    });
    expect(await run(messages, { action: "read" })).toMatchObject({
      error: expect.stringContaining("needs a message id"),
    });
  });
});
