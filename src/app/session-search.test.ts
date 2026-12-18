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
  rankSessionSearch,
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
});
