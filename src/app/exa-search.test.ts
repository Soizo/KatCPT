/** Search regressions: MCP text parsing, the 40-source cap, the per-query
 * cursor that makes a repeat request the next round, and the one reconnect a
 * dead session gets. */

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  callTool: vi.fn(),
  connect: vi.fn(),
  close: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));

vi.mock("@modelcontextprotocol/sdk/client/index.js", () => ({
  Client: class {
    connect = mocks.connect;
    callTool = mocks.callTool;
    close = mocks.close;
  },
}));

vi.mock("@modelcontextprotocol/sdk/client/streamableHttp.js", () => ({
  StreamableHTTPClientTransport: class {},
}));

const record = (title: string, url: string, content = "") =>
  `Title: ${title}\nURL: ${url}\nHighlights:\n${content}`;

const textResult = (...records: string[]) => ({
  content: [{ type: "text", text: records.join("\n\n---\n\n") }],
});

beforeEach(() => {
  vi.resetModules();
  mocks.callTool.mockReset();
  mocks.connect.mockReset();
  mocks.close.mockReset();
  mocks.connect.mockResolvedValue(undefined);
  mocks.close.mockResolvedValue(undefined);
});

describe("parseExaText", () => {
  it("reads title, url, domain and content and skips bad records", async () => {
    const { parseExaText } = await import("./exa-search");
    expect(
      parseExaText(
        [
          "Title: Alpha\nURL: https://alpha.test/a\nHighlights:\nfirst",
          "Title: N/A\nURL: https://beta.test/b\nText:\nsecond",
          "URL: not a url\nHighlights:\nignored",
        ].join("\n\n---\n\n"),
      ),
    ).toEqual([
      {
        title: "Alpha",
        domain: "alpha.test",
        url: "https://alpha.test/a",
        content: "first",
      },
      {
        title: "https://beta.test/b",
        domain: "beta.test",
        url: "https://beta.test/b",
        content: "second",
      },
    ]);
  });

  it("refuses a source whose url is not a web page", async () => {
    const { parseExaText } = await import("./exa-search");
    expect(
      parseExaText(
        [
          "Title: Script\nURL: javascript:alert(1)\nHighlights:\nbad",
          "Title: Data\nURL: data:text/html,<script>alert(1)</script>\nHighlights:\nbad",
          "Title: File\nURL: file:///etc/passwd\nHighlights:\nbad",
          "Title: Good\nURL: https://good.test/a\nHighlights:\nkept",
        ].join("\n\n---\n\n"),
      ),
    ).toEqual([
      {
        title: "Good",
        domain: "good.test",
        url: "https://good.test/a",
        content: "kept",
      },
    ]);
  });

  it("keeps one record per URL", async () => {
    const { parseExaText } = await import("./exa-search");
    expect(
      parseExaText(
        "Title: A\nURL: https://a.test/x\nHighlights:\none\n\n---\n\nTitle: B\nURL: https://a.test/x\nHighlights:\ntwo",
      ),
    ).toEqual([
      {
        title: "A",
        domain: "a.test",
        url: "https://a.test/x",
        content: "one",
      },
    ]);
  });
});

describe("clampLimit", () => {
  it("defaults to eight and caps at forty", async () => {
    const { clampLimit } = await import("./exa-search");
    expect(clampLimit(undefined)).toBe(8);
    expect(clampLimit(0)).toBe(1);
    expect(clampLimit(12.9)).toBe(12);
    expect(clampLimit(41)).toBe(40);
    expect(clampLimit("20")).toBe(8);
  });
});

describe("searchWeb", () => {
  it("returns the next batch when the same query repeats", async () => {
    mocks.callTool
      .mockResolvedValueOnce(
        textResult(
          record("A", "https://a.test/a"),
          record("B", "https://b.test/b"),
        ),
      )
      .mockResolvedValueOnce(
        textResult(
          record("A", "https://a.test/a"),
          record("B", "https://b.test/b"),
          record("C", "https://c.test/c"),
          record("D", "https://d.test/d"),
          record("E", "https://e.test/e"),
        ),
      )
      .mockResolvedValueOnce(
        textResult(
          record("A", "https://a.test/a"),
          record("B", "https://b.test/b"),
          record("C", "https://c.test/c"),
          record("D", "https://d.test/d"),
          record("E", "https://e.test/e"),
        ),
      );

    const { searchWeb } = await import("./exa-search");
    expect(await searchWeb("cats", 2)).toHaveLength(2);
    expect(mocks.callTool).toHaveBeenLastCalledWith(
      { name: "web_search_exa", arguments: { query: "cats", numResults: 2 } },
      undefined,
      expect.anything(),
    );

    const next = await searchWeb("cats", 2);
    expect(next.map((source) => source.url)).toEqual([
      "https://c.test/c",
      "https://d.test/d",
    ]);
    expect(mocks.callTool).toHaveBeenLastCalledWith(
      { name: "web_search_exa", arguments: { query: "cats", numResults: 100 } },
      undefined,
      expect.anything(),
    );

    const last = await searchWeb("cats", 2);
    expect(last.map((source) => source.url)).toEqual(["https://e.test/e"]);

    expect(await searchWeb("cats", 2)).toEqual([]);
    expect(await searchWeb("cats", 2)).toEqual([]);
    // The second round cached Exa's 100-source pool, so the third round is
    // served locally instead of spending another rate-limited call.
    expect(mocks.callTool).toHaveBeenCalledTimes(2);
  });

  it("caps each source and the whole batch", async () => {
    const long = "x".repeat(5_000);
    mocks.callTool.mockResolvedValueOnce(
      textResult(
        ...Array.from({ length: 40 }, (_, index) =>
          record(`Source ${index}`, `https://source${index}.test/page`, long),
        ),
      ),
    );

    const { searchWeb } = await import("./exa-search");
    const sources = await searchWeb("long", 40);
    const total = sources.reduce(
      (sum, source) => sum + source.content.length,
      0,
    );

    expect(sources).toHaveLength(40);
    expect(sources[0]?.content.length).toBeLessThanOrEqual(301);
    expect(total).toBeLessThanOrEqual(12_040);
  });

  it("fails fast for the rest of the rate-limit cooldown", async () => {
    mocks.callTool.mockRejectedValueOnce({ code: 429 });
    const { searchWeb } = await import("./exa-search");
    await expect(searchWeb("cats")).rejects.toThrow(/rate limit/i);
    await expect(searchWeb("dogs")).rejects.toThrow(/rate limit/i);
    // The second query never reached the provider.
    expect(mocks.callTool).toHaveBeenCalledTimes(1);
  });

  it("reconnects once when the session is gone", async () => {
    mocks.callTool
      .mockRejectedValueOnce(new Error("session not found"))
      .mockResolvedValueOnce(textResult(record("A", "https://a.test/a")));

    const { searchWeb } = await import("./exa-search");
    expect(await searchWeb("cats")).toHaveLength(1);
    expect(mocks.callTool).toHaveBeenCalledTimes(2);
    expect(mocks.connect).toHaveBeenCalledTimes(2);
  });
});

describe("page reads", () => {
  it("reads the title, url and body of a fetched page", async () => {
    const { parseExaPage } = await import("./exa-search");
    expect(
      parseExaPage(
        "# Doomworld thread\nURL: https://www.doomworld.com/forum/topic/1\n\nPost body.",
        "https://fallback.test/page",
      ),
    ).toEqual({
      title: "Doomworld thread",
      domain: "www.doomworld.com",
      url: "https://www.doomworld.com/forum/topic/1",
      markdown: "Post body.",
    });
  });

  it("fetches a page through web_fetch_exa", async () => {
    mocks.callTool.mockResolvedValueOnce({
      content: [
        {
          type: "text",
          text: "# Thread\nURL: https://www.doomworld.com/forum/topic/1\n\nBody",
        },
      ],
    });

    const { fetchPageViaExa } = await import("./exa-search");
    const page = await fetchPageViaExa(
      "https://www.doomworld.com/forum/topic/1",
    );

    expect(page).toMatchObject({
      title: "Thread",
      domain: "www.doomworld.com",
      markdown: "Body",
    });
    expect(mocks.callTool).toHaveBeenLastCalledWith(
      {
        name: "web_fetch_exa",
        arguments: {
          urls: ["https://www.doomworld.com/forum/topic/1"],
          maxCharacters: 8_000,
        },
      },
      undefined,
      expect.anything(),
    );
  });
});
