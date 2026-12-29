/** Search regressions: MCP text parsing, the 40-source cap, the per-query
 * cursor that makes a repeat request the next round, and the one reconnect a
 * dead session gets. */

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  callTool: vi.fn(),
  connect: vi.fn(),
  close: vi.fn(),
  fetch: vi.fn(),
  transportFetch: [] as unknown[],
}));

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: mocks.fetch }));

vi.mock("@modelcontextprotocol/sdk/client/index.js", () => ({
  Client: class {
    connect = mocks.connect;
    callTool = mocks.callTool;
    close = mocks.close;
  },
}));

vi.mock("@modelcontextprotocol/sdk/client/streamableHttp.js", () => ({
  StreamableHTTPClientTransport: class {
    constructor(_url: unknown, options?: { fetch?: unknown }) {
      mocks.transportFetch.push(options?.fetch);
    }
  },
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
  mocks.fetch.mockReset();
  mocks.transportFetch.length = 0;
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

  it("keeps cursors separate per profile scope", async () => {
    mocks.callTool.mockResolvedValue(
      textResult(
        record("A", "https://a.test/a"),
        record("B", "https://b.test/b"),
      ),
    );
    const { searchWeb } = await import("./exa-search");
    expect((await searchWeb("cats", 1, "profile-a")).map((s) => s.url)).toEqual(
      ["https://a.test/a"],
    );
    // The other profile starts its own first round instead of inheriting
    // profile-a's seen-set and pool.
    expect((await searchWeb("cats", 1, "profile-b")).map((s) => s.url)).toEqual(
      ["https://a.test/a"],
    );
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

  it("gives the MCP transport the resilient fetch, not the raw plugin", async () => {
    mocks.callTool.mockResolvedValueOnce(
      textResult(record("A", "https://a.test/a")),
    );
    const { searchWeb } = await import("./exa-search");
    await searchWeb("cats");

    const transportFetch = mocks.transportFetch[0] as (
      url: string,
      init?: RequestInit,
    ) => Promise<Response>;
    expect(transportFetch).toBeTypeOf("function");
    // An already-sent POST with a transport failure is never replayed below
    // the MCP layer; the caller decides whether a new tool call is warranted.
    const failure = new Error("error sending request for url (x)");
    mocks.fetch.mockRejectedValueOnce(failure);
    await expect(
      transportFetch("https://mcp.exa.ai/mcp", { method: "POST" }),
    ).rejects.toBe(failure);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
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

const jsonResponse = (data: unknown) =>
  new Response(JSON.stringify(data), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

describe("mapSources", () => {
  it("keeps only web URLs, derives the domain and dedupes", async () => {
    const { mapSources } = await import("./exa-search");
    expect(
      mapSources([
        { title: "A", url: "https://a.test/x", content: "one" },
        { title: "", url: "https://a.test/x", content: "dup" },
        { url: "javascript:alert(1)", content: "bad" },
        { url: "not a url" },
        { url: "https://b.test/y" },
      ]),
    ).toEqual([
      { title: "A", domain: "a.test", url: "https://a.test/x", content: "one" },
      {
        title: "https://b.test/y",
        domain: "b.test",
        url: "https://b.test/y",
        content: "",
      },
    ]);
  });
});

describe("keyed Exa REST", () => {
  it("searches with the key header and maps highlights", async () => {
    mocks.fetch.mockResolvedValueOnce(
      jsonResponse({
        results: [
          {
            title: "Alpha",
            url: "https://alpha.test/a",
            highlights: ["first", "second"],
          },
          { title: "Beta", url: "https://beta.test/b", text: "body" },
        ],
      }),
    );
    const { searchExaRest } = await import("./exa-search");
    expect(await searchExaRest("cats", 5, "key-123")).toEqual([
      {
        title: "Alpha",
        domain: "alpha.test",
        url: "https://alpha.test/a",
        content: "first\nsecond",
      },
      {
        title: "Beta",
        domain: "beta.test",
        url: "https://beta.test/b",
        content: "body",
      },
    ]);
    const [url, init] = mocks.fetch.mock.calls[0] ?? [];
    expect(url).toBe("https://api.exa.ai/search");
    expect(init).toMatchObject({
      method: "POST",
      headers: { "x-api-key": "key-123" },
    });
    expect(JSON.parse((init as { body: string }).body)).toMatchObject({
      query: "cats",
      numResults: 5,
    });
  });

  it("clamps the REST result count to forty", async () => {
    mocks.fetch.mockResolvedValueOnce(jsonResponse({ results: [] }));
    const { searchExaRest } = await import("./exa-search");
    await searchExaRest("cats", 100, "k");
    const init = mocks.fetch.mock.calls[0]?.[1] as { body: string };
    expect(JSON.parse(init.body).numResults).toBe(40);
  });

  it("extracts a page through /contents", async () => {
    mocks.fetch.mockResolvedValueOnce(
      jsonResponse({
        results: [
          {
            title: "Thread",
            url: "https://www.doomworld.com/forum/topic/1",
            text: "Post body.",
          },
        ],
      }),
    );
    const { extractExaRest } = await import("./exa-search");
    const page = await extractExaRest(
      "https://www.doomworld.com/forum/topic/1",
      "k",
    );
    expect(page).toEqual({
      title: "Thread",
      domain: "www.doomworld.com",
      url: "https://www.doomworld.com/forum/topic/1",
      markdown: "Post body.",
    });
    const [url, init] = mocks.fetch.mock.calls[0] ?? [];
    expect(url).toBe("https://api.exa.ai/contents");
    expect(JSON.parse((init as { body: string }).body)).toMatchObject({
      urls: ["https://www.doomworld.com/forum/topic/1"],
      text: true,
    });
  });

  it("returns a 429 as a quota error without retrying or waiting", async () => {
    mocks.fetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "rate limited" }), {
        status: 429,
        headers: { "content-type": "application/json" },
      }),
    );
    const { searchExaRest } = await import("./exa-search");
    await expect(searchExaRest("cats", 5, "k")).rejects.toThrow(
      "HTTP 429: rate limited",
    );
    // A quota answer is not a network drop: one call, no retry, no wait.
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("fails an empty contents response", async () => {
    mocks.fetch.mockResolvedValueOnce(
      jsonResponse({ results: [{ text: "   " }] }),
    );
    const { extractExaRest } = await import("./exa-search");
    await expect(extractExaRest("https://a.test/x", "k")).rejects.toThrow();
  });
});
