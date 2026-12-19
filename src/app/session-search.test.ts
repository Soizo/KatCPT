// @vitest-environment happy-dom

import { describe, expect, it, vi } from "vitest";
import type { SessionRepository } from "./user-data-schema";

vi.mock("./user-data", () => ({
  readSessionMeta: vi.fn(),
  readSessionMessages: vi.fn(),
}));

import {
  buildSnippet,
  extractSessionTexts,
  matchRawRanges,
  matchTier,
  normalizePunctuation,
  rankSessionSearch,
  stripMarkdown,
  stripPunctuation,
  type SessionSearchDocument,
} from "./session-search";

const message = (
  id: string,
  role: string,
  content: unknown[],
  extra: Record<string, unknown> = {},
) => ({
  message: {
    id,
    role,
    content,
    createdAt: new Date(0),
    attachments: [],
    metadata: { custom: {} },
    ...extra,
  },
});

const doc = ({
  id,
  title,
  texts = [],
  updatedAt,
  createdAt,
  exposedId,
}: {
  id: string;
  title: string;
  texts?: { text: string; selected: boolean }[];
  updatedAt?: number;
  createdAt?: number;
  exposedId?: string;
}): SessionSearchDocument => ({
  id,
  exposedId: exposedId ?? id,
  title,
  updatedAt,
  createdAt,
  texts: texts.map((entry, index) => ({
    id: `${id}-m${index}`,
    text: entry.text,
    selected: entry.selected,
  })),
});

describe("extractSessionTexts", () => {
  it("splits selected and abandoned branches and skips non-text turns", () => {
    const repository: SessionRepository = {
      headId: "a2",
      messages: [
        {
          ...message("root", "user", [{ type: "text", text: "root question" }]),
          parentId: null,
        },
        {
          ...message("a1", "assistant", [
            { type: "reasoning", text: "hidden thought" },
            { type: "tool-call", toolName: "search", args: {} },
            { type: "text", text: "active answer" },
          ]),
          parentId: "root",
        },
        {
          ...message(
            "cmd",
            "user",
            [
              { type: "data", name: "command", data: { name: "compact" } },
              { type: "text", text: "compact args" },
            ],
            {
              metadata: { custom: { command: { name: "compact", args: "" } } },
            },
          ),
          parentId: "a1",
        },
        {
          ...message("a2", "assistant", [{ type: "text", text: "final" }]),
          parentId: "cmd",
        },
        {
          ...message("b1", "user", [
            { type: "text", text: "abandoned question" },
            { type: "image", image: "data:image/png;base64,AA==" },
          ]),
          parentId: "root",
        },
        {
          ...message("b2", "assistant", [
            { type: "reasoning", text: "only reasoning" },
          ]),
          parentId: "b1",
        },
      ],
    };

    expect(extractSessionTexts(repository)).toEqual([
      { id: "root", text: "root question", selected: true },
      { id: "a1", text: "active answer", selected: true },
      { id: "a2", text: "final", selected: true },
      { id: "b1", text: "abandoned question", selected: false },
    ]);
  });
});

describe("search normalization helpers", () => {
  it("folds full-width characters and normalizes typographic quotes", () => {
    expect(normalizePunctuation("ＡＢＣ　１２３")).toBe("ABC 123");
    expect(normalizePunctuation("‘hello’ “world” ‚x‛ „y‟ ′a″")).toBe(
      "'hello' \"world\" 'x' \"y\" 'a\"",
    );
  });

  it("strips Unicode punctuation and symbols while keeping letters and spaces", () => {
    expect(stripPunctuation("Hello, world! (cost: 5€)")).toBe(
      "Hello world cost 5",
    );
    expect(stripPunctuation("a-b/c.d_snake")).toBe("abcdsnake");
  });

  it("strips markdown formatting while keeping prose words and punctuation", () => {
    const markdown = [
      "# Heading **bold**, _calm_ sentence.",
      "",
      "> quoted with `code` and [link text](https://example.com)",
      "",
      "- item one",
      "1. numbered two",
      "",
      "```ts",
      "const answer = 42;",
      "```",
      "",
      "![alt text](image.png)",
      "---",
    ].join("\n");
    const stripped = stripMarkdown(markdown);
    expect(stripped).toContain("Heading bold, calm sentence.");
    expect(stripped).toContain("quoted with code and link text");
    expect(stripped).toContain("item one");
    expect(stripped).toContain("numbered two");
    expect(stripped).toContain("const answer = 42;");
    expect(stripped).toContain("alt text");
    expect(stripped).not.toContain("```");
    expect(stripped).not.toContain("**");
    expect(stripped).not.toContain("https://example.com");
  });
});

describe("matchTier", () => {
  it("reports each tier in order and null for misses or empty queries", () => {
    expect(matchTier("Alpha beta", "BETA")).toBe(0);
    expect(matchTier("don’t stop", "don't stop")).toBe(1);
    expect(matchTier("**hello** world", "hello world")).toBe(2);
    expect(matchTier("hello, world!", "hello world")).toBe(3);
    expect(matchTier("hello", "missing")).toBeNull();
    expect(matchTier("hello", "   ")).toBeNull();
    expect(matchTier("hello", "...")).toBeNull();
  });

  it("returns the best matching tier when several would match", () => {
    expect(matchTier("don’t **stop**", "don't **stop**")).toBe(1);
    expect(matchTier("**hello** world, again", "hello world, again")).toBe(2);
  });
});

describe("matchRawRanges", () => {
  it("returns raw case-insensitive, non-overlapping tier-0 ranges", () => {
    expect(matchRawRanges("the cat sat on the mat", "the")).toEqual([
      { start: 0, end: 3 },
      { start: 15, end: 18 },
    ]);
    expect(matchRawRanges("Alpha alpha ALPHA", "alpha")).toEqual([
      { start: 0, end: 5 },
      { start: 6, end: 11 },
      { start: 12, end: 17 },
    ]);
    expect(matchRawRanges("aaa", "aa")).toEqual([{ start: 0, end: 2 }]);
    expect(matchRawRanges("anything", "")).toEqual([]);
    expect(matchRawRanges("anything", "zzz")).toEqual([]);
  });

  it("maps a cross-markdown match to the raw span covering the matched words", () => {
    const text = "**哈富婆**是";
    const ranges = matchRawRanges(text, "哈富婆是");
    expect(ranges).toEqual([{ start: 2, end: 8 }]);
    expect(ranges.map((range) => text.slice(range.start, range.end))).toEqual([
      "哈富婆**是",
    ]);
  });

  it("maps loose-tier spans back to raw text", () => {
    expect(matchRawRanges("don’t stop", "don't stop")).toEqual([
      { start: 0, end: 10 },
    ]);
    expect(matchRawRanges("ｈｅｌｌｏ world", "hello world")).toEqual([
      { start: 0, end: 11 },
    ]);
    expect(matchRawRanges("½ cup", "1⁄2")).toEqual([{ start: 0, end: 1 }]);
    expect(matchRawRanges("hello, world!", "hello world")).toEqual([
      { start: 0, end: 12 },
    ]);
  });
});

describe("rankSessionSearch", () => {
  it("orders id-prefix sessions first, then title, selected and unselected matches, filtering misses", () => {
    const docs = [
      doc({
        id: "unselected",
        title: "Other",
        texts: [{ text: "alpha on a branch", selected: false }],
        updatedAt: 400,
      }),
      doc({
        id: "selected",
        title: "Other",
        texts: [{ text: "alpha on the active branch", selected: true }],
        updatedAt: 300,
      }),
      doc({ id: "title", title: "Alpha plans", updatedAt: 200 }),
      doc({
        id: "prefix",
        exposedId: "alpha-session",
        title: "Unrelated",
        updatedAt: 100,
      }),
      doc({
        id: "miss",
        title: "Beta",
        texts: [{ text: "gamma", selected: true }],
        updatedAt: 500,
      }),
    ];

    expect(rankSessionSearch("  ALPHA ", docs).map((r) => r.id)).toEqual([
      "prefix",
      "title",
      "selected",
      "unselected",
    ]);
  });

  it("breaks equal-category ties by match position, coverage, then recency", () => {
    const position = rankSessionSearch("needle", [
      doc({ id: "late", title: "xx needle" }),
      doc({ id: "early", title: "x needle" }),
    ]);
    expect(position.map((r) => r.id)).toEqual(["early", "late"]);

    const coverage = rankSessionSearch("needle", [
      doc({ id: "long", title: "needle followed by many words" }),
      doc({ id: "short", title: "needle" }),
    ]);
    expect(coverage.map((r) => r.id)).toEqual(["short", "long"]);

    const recency = rankSessionSearch("needle", [
      doc({ id: "older-update", title: "needle", updatedAt: 100 }),
      doc({ id: "newer-create", title: "needle", createdAt: 400 }),
      doc({
        id: "newer-update",
        title: "needle",
        updatedAt: 300,
        createdAt: 10,
      }),
    ]);
    expect(recency.map((r) => r.id)).toEqual([
      "newer-create",
      "newer-update",
      "older-update",
    ]);

    const categoryDominatesQuality = rankSessionSearch("needle", [
      doc({
        id: "selected-early",
        title: "other",
        texts: [{ text: "needle", selected: true }],
      }),
      doc({ id: "title-late", title: "a long title with needle at the end" }),
    ]);
    expect(categoryDominatesQuality.map((r) => r.id)).toEqual([
      "title-late",
      "selected-early",
    ]);
  });

  it("builds snippets from the best message match, preferring the selected branch", () => {
    const results = rankSessionSearch("needle", [
      doc({
        id: "session",
        title: "Other",
        texts: [
          { text: "abandoned needle branch", selected: false },
          { text: `${"x".repeat(100)} active needle here`, selected: true },
        ],
      }),
      doc({ id: "title-only", title: "Needle title" }),
    ]);
    const session = results.find((r) => r.id === "session");
    const titleOnly = results.find((r) => r.id === "title-only");
    const snippet = session?.snippet ?? "";
    expect(snippet).toContain("active needle here");
    expect(snippet).not.toContain("abandoned");
    expect(snippet.startsWith("…")).toBe(true);
    expect(session?.messageId).toBe("session-m1");
    expect(titleOnly?.snippet).toBeUndefined();
    expect(titleOnly?.messageId).toBeUndefined();
  });

  it("reports the matched message id for unselected branches too", () => {
    const [result] = rankSessionSearch("needle", [
      doc({
        id: "branch",
        title: "Other",
        texts: [{ text: "needle on an old branch", selected: false }],
      }),
    ]);
    expect(result?.snippet).toContain("needle");
    expect(result?.messageId).toBe("branch-m0");
  });

  it("orders matches within a category by tier before quality and recency", () => {
    const results = rankSessionSearch("hello world", [
      doc({
        id: "tier3",
        title: "Other",
        texts: [{ text: "hello, world!", selected: true }],
        updatedAt: 500,
      }),
      doc({
        id: "tier2",
        title: "Other",
        texts: [{ text: "**hello** world", selected: true }],
        updatedAt: 400,
      }),
      doc({
        id: "tier1",
        title: "Other",
        texts: [{ text: "ｈｅｌｌｏ world", selected: true }],
        updatedAt: 300,
      }),
      doc({
        id: "tier0",
        title: "Other",
        texts: [{ text: "hello world", selected: true }],
        updatedAt: 200,
      }),
    ]);
    expect(results.map((result) => result.id)).toEqual([
      "tier0",
      "tier1",
      "tier2",
      "tier3",
    ]);
    expect(results.map((result) => result.tier)).toEqual([0, 1, 2, 3]);
  });

  it("leads with title matches, then grades whole-word hits within a category", () => {
    const results = rankSessionSearch("hello world", [
      doc({
        id: "selected-loose",
        title: "Other",
        texts: [{ text: "hello, world!", selected: true }],
      }),
      doc({
        id: "unselected-exact",
        title: "Other",
        texts: [{ text: "hello world", selected: false }],
      }),
      doc({ id: "title-exact", title: "Hello world plans" }),
    ]);
    // Category leads: the title match comes first even though its case differs,
    // then the selected-branch match, then the unselected-branch one.
    expect(results.map((result) => result.id)).toEqual([
      "title-exact",
      "selected-loose",
      "unselected-exact",
    ]);
    expect(results.find((result) => result.id === "title-exact")?.tier).toBe(0);
  });

  it("prefers a whole word over a case-folded word over a substring (SEAB)", () => {
    const results = rankSessionSearch("SEAB", [
      doc({
        id: "substring",
        title: "Other",
        texts: [{ text: "parseable", selected: true }],
      }),
      doc({
        id: "folded-word",
        title: "Other",
        texts: [{ text: "the seab exam", selected: true }],
      }),
      doc({
        id: "exact-word",
        title: "Other",
        texts: [{ text: "the SEAB exam", selected: true }],
      }),
    ]);
    expect(results.map((result) => result.id)).toEqual([
      "exact-word",
      "folded-word",
      "substring",
    ]);
  });

  it("ranks a title match above a whole-word message match (东方)", () => {
    const results = rankSessionSearch("东方", [
      doc({
        id: "body-word",
        title: "三角洲鼠鼠梗解析",
        texts: [{ text: "你是想聊「东方」相关", selected: true }],
      }),
      doc({ id: "title-match", title: "东方奥赛" }),
    ]);
    // The title opens with the query; it leads even though the body hit is a
    // bracket-bounded whole word (CJK has no spaces, so 「东方」 grades higher).
    expect(results.map((result) => result.id)).toEqual([
      "title-match",
      "body-word",
    ]);
  });

  it("returns loose-tier message matches with snippets", () => {
    const [result] = rankSessionSearch("hello world", [
      doc({
        id: "loose",
        title: "Other",
        texts: [{ text: "**hello** world", selected: true }],
      }),
    ]);
    expect(result?.tier).toBe(2);
    expect(result?.snippet).toContain("hello");
    expect(result?.snippet).toContain("world");
  });
});

describe("buildSnippet", () => {
  it("cuts around the first match with ellipses at both ends", () => {
    const text = `${"a".repeat(100)} beta ${"b".repeat(100)}`;
    const snippet = buildSnippet(text, "BETA");
    expect(snippet).toBeDefined();
    expect(snippet?.startsWith("…")).toBe(true);
    expect(snippet?.endsWith("…")).toBe(true);
    expect(snippet?.toLowerCase()).toContain("beta");
    // A short window (sidebar-sized) plus the two ellipses.
    expect(snippet?.replaceAll("…", "").length).toBe(30);
    // The match sits near the middle, so a narrow truncated line still shows it.
    expect(snippet?.toLowerCase().indexOf("beta")).toBeLessThan(20);
  });

  it("omits ellipses on uncut sides and returns short text unchanged", () => {
    expect(buildSnippet("short needle", "needle")).toBe("short needle");
    const atStart = buildSnippet(`needle ${"x".repeat(100)}`, "needle");
    expect(atStart?.startsWith("…")).toBe(false);
    expect(atStart?.startsWith("needle")).toBe(true);
    expect(atStart?.endsWith("…")).toBe(true);
    const atEnd = buildSnippet(`${"x".repeat(100)} needle`, "needle");
    expect(atEnd?.startsWith("…")).toBe(true);
    expect(atEnd?.endsWith("needle")).toBe(true);
    expect(buildSnippet("no match here", "needle")).toBeUndefined();
  });

  it.each([
    {
      label: "punctuation-normalized",
      text: `${"x".repeat(100)} don’t stop ${"y".repeat(100)}`,
      query: "don't",
      context: "don’t stop",
    },
    {
      label: "markdown-stripped",
      text: `${"x".repeat(100)} **hello** world ${"y".repeat(100)}`,
      query: "hello world",
      context: "**hello** world",
    },
    {
      label: "punctuation-stripped",
      text: `${"x".repeat(100)} hello, world! ${"y".repeat(100)}`,
      query: "hello world",
      context: "hello, world!",
    },
  ])(
    "centers a raw-text window for $label matches",
    ({ text, query, context }) => {
      const snippet = buildSnippet(text, query);
      expect(snippet?.startsWith("…")).toBe(true);
      expect(snippet?.endsWith("…")).toBe(true);
      expect(snippet).toContain(context);
      expect(snippet?.replaceAll("…", "").length).toBe(30);
    },
  );
});
