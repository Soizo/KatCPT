/** Search-chain regressions: capability resolution (which sources can extract
 * a page, which need a key or URL), fallback order and failure aggregation,
 * the legacy single-source migration, the per-source response mapping and the
 * limit clamps. Keys and fetch are mocked like the other store/search tests. */

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), invoke: vi.fn() }));

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: mocks.fetch }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

import { seed } from "./defaults";
import { httpSearch } from "./search-custom";
import { firecrawlExtract, firecrawlSearch } from "./search-firecrawl";
import { requestJson } from "./search-http";
import { resolveSearchChain, searchWithChain } from "./search-provider";
import { searxngSearch } from "./search-searxng";
import { tavilyExtract, tavilySearch } from "./search-tavily";
import { setCache } from "./user-data-state";
import { normalize, type SearchSource } from "./user-data-schema";
import type { SearchPrefs } from "./user-data";

const keychain = new Map<string, string>();

const jsonResponse = (data: unknown) =>
  new Response(JSON.stringify(data), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const errorResponse = (status: number, error: string) =>
  new Response(JSON.stringify({ error }), {
    status,
    headers: { "content-type": "application/json" },
  });

const source = (
  kind: SearchSource["kind"],
  extra: Partial<SearchSource> = {},
): SearchSource => ({
  id: kind,
  kind,
  enabled: true,
  // Like the add flow: keyed kinds carry their instance key reference.
  ...(["exa", "firecrawl", "tavily", "http"].includes(kind)
    ? { keyRef: `search-default-${kind}` }
    : {}),
  ...extra,
});

const setSearch = (search: SearchPrefs) => {
  const data = seed();
  data.profiles[0].prefs.search = search;
  setCache(data);
};

const setSources = (...sources: SearchSource[]) => setSearch({ sources });

const lastInit = () => mocks.fetch.mock.calls[0]?.[1] as { body: string };

beforeEach(() => {
  mocks.fetch.mockReset();
  mocks.invoke.mockReset();
  keychain.clear();
  mocks.invoke.mockImplementation(async (cmd: string, args?: unknown) => {
    const a = (args ?? {}) as Record<string, unknown>;
    if (cmd === "get_secret")
      return keychain.get(a.reference as string) ?? null;
    return null;
  });
  setSources(source("exa"));
});

describe("resolveSearchChain", () => {
  it("keeps the keyless Exa default with a page extract", async () => {
    const chain = await resolveSearchChain();
    expect(chain).toHaveLength(1);
    expect(chain[0].provider?.extract).toBeTypeOf("function");
    // No key stored, so no REST call is made just to resolve.
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("upgrades Exa to the REST API when a key is stored", async () => {
    keychain.set("search-default-exa", "k");
    mocks.fetch.mockResolvedValueOnce(jsonResponse({ results: [] }));
    const chain = await resolveSearchChain();
    await chain[0].provider?.search("cats", 5);
    expect(mocks.fetch.mock.calls[0]?.[0]).toBe("https://api.exa.ai/search");
    expect(chain[0].provider?.extract).toBeTypeOf("function");
  });

  it("records a missing Firecrawl key as a skip reason", async () => {
    setSources(source("firecrawl"));
    const chain = await resolveSearchChain();
    expect(chain[0].provider).toBeNull();
    expect(chain[0].reason).toMatch(/needs an API key/);

    keychain.set("search-default-firecrawl", "k");
    const keyed = await resolveSearchChain();
    expect(keyed[0].provider?.extract).toBeTypeOf("function");
  });

  it("requires a SearXNG URL", async () => {
    setSources(source("searxng"));
    const chain = await resolveSearchChain();
    expect(chain[0].reason).toMatch(/needs a URL/);
  });

  it("gives custom HTTP and MCP sources no extract", async () => {
    setSources(
      source("http", { url: "https://api.test/search" }),
      source("mcp", { url: "https://mcp.test" }),
    );
    const chain = await resolveSearchChain();
    expect(chain[0].provider?.extract).toBeUndefined();
    expect(chain[1].provider?.extract).toBeUndefined();
  });

  it("skips disabled sources entirely", async () => {
    setSources(source("firecrawl", { enabled: false }), source("exa"));
    const chain = await resolveSearchChain();
    expect(chain).toHaveLength(1);
    expect(chain[0].label).toBe("Exa");
  });
});

describe("searchWithChain", () => {
  it("falls through to the next source on a provider error", async () => {
    keychain.set("search-default-firecrawl", "k");
    keychain.set("search-default-tavily", "k");
    setSources(source("firecrawl"), source("tavily"));
    mocks.fetch
      .mockResolvedValueOnce(errorResponse(500, "boom"))
      .mockResolvedValueOnce(
        jsonResponse({
          results: [{ title: "A", url: "https://a.test/x", content: "one" }],
        }),
      );
    const tried: string[] = [];
    const sources = await searchWithChain("cats", 5, (label) =>
      tried.push(label),
    );
    expect(sources).toHaveLength(1);
    expect(tried).toEqual(["Firecrawl", "Tavily"]);
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });

  it("falls through on a quota answer", async () => {
    keychain.set("search-default-firecrawl", "k");
    keychain.set("search-default-tavily", "k");
    setSources(source("firecrawl"), source("tavily"));
    mocks.fetch
      .mockResolvedValueOnce(errorResponse(429, "rate limit"))
      .mockResolvedValueOnce(jsonResponse({ results: [] }));
    expect(await searchWithChain("cats", 5)).toEqual([]);
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });

  it("treats an empty answer as an answer and stops", async () => {
    keychain.set("search-default-tavily", "k");
    setSources(
      source("searxng", { url: "https://searx.test" }),
      source("tavily"),
    );
    mocks.fetch.mockResolvedValueOnce(jsonResponse({ results: [] }));
    expect(await searchWithChain("cats", 5)).toEqual([]);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("aggregates every reason when the whole chain fails", async () => {
    keychain.set("search-default-firecrawl", "k");
    keychain.set("search-default-tavily", "k");
    setSources(source("firecrawl"), source("tavily"));
    mocks.fetch
      .mockResolvedValueOnce(errorResponse(500, "boom"))
      .mockResolvedValueOnce(errorResponse(401, "bad key"));
    await expect(searchWithChain("cats", 5)).rejects.toThrow(
      "Firecrawl: HTTP 500: boom; Tavily: HTTP 401: bad key",
    );
  });

  it("skips a misconfigured source and still answers", async () => {
    keychain.set("search-default-tavily", "k");
    setSources(source("firecrawl"), source("tavily"));
    mocks.fetch.mockResolvedValueOnce(
      jsonResponse({
        results: [{ title: "A", url: "https://a.test/x", content: "one" }],
      }),
    );
    expect(await searchWithChain("cats", 5)).toHaveLength(1);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("reports when no source is enabled", async () => {
    setSources();
    await expect(searchWithChain("cats", 5)).rejects.toThrow(
      /No enabled search source/,
    );
  });
});

describe("legacy search migration", () => {
  const migrated = (legacy: unknown) => {
    const data = seed();
    (data.profiles[0].prefs as { search: unknown }).search = legacy;
    return normalize(data).profiles[0].prefs.search.sources;
  };

  it("moves the single source into a one-entry chain keeping its key ref", () => {
    expect(migrated({ provider: "firecrawl" })).toEqual([
      {
        id: "firecrawl",
        kind: "firecrawl",
        enabled: true,
        keyRef: "search-default-firecrawl",
      },
    ]);
  });

  it("carries custom URLs, field mappings and tool names over", () => {
    expect(
      migrated({
        provider: "http",
        http: { url: "https://api.test/s", resultsPath: "data.web" },
      }),
    ).toEqual([
      {
        id: "http",
        kind: "http",
        enabled: true,
        keyRef: "search-default-http",
        url: "https://api.test/s",
        fields: { resultsPath: "data.web" },
      },
    ]);
    expect(
      migrated({ provider: "searxng", searxngUrl: "https://s.test" }),
    ).toMatchObject([{ url: "https://s.test" }]);
    expect(
      migrated({ provider: "mcp", mcp: { url: "https://m.test", tool: "s" } }),
    ).toMatchObject([{ url: "https://m.test", tool: "s" }]);
  });

  it("keeps an explicit sources array, even empty, and drops bad entries", () => {
    expect(migrated({ sources: [] })).toEqual([]);
    expect(
      migrated({
        sources: [
          source("exa"),
          source("exa"),
          { id: "x", kind: "nope", enabled: true },
          { kind: "tavily", enabled: true },
        ],
      }),
    ).toEqual([source("exa")]);
  });
});

describe("adapter mapping", () => {
  it("reads Firecrawl v1 rows and v2 data.web rows", async () => {
    mocks.fetch.mockResolvedValueOnce(
      jsonResponse({
        data: [{ title: "A", url: "https://a.test/x", description: "one" }],
      }),
    );
    expect(await firecrawlSearch("q", 5, "k")).toEqual([
      { title: "A", domain: "a.test", url: "https://a.test/x", content: "one" },
    ]);

    mocks.fetch.mockResolvedValueOnce(
      jsonResponse({
        data: {
          web: [{ title: "B", url: "https://b.test/y", description: "two" }],
        },
      }),
    );
    expect(await firecrawlSearch("q", 5, "k")).toEqual([
      { title: "B", domain: "b.test", url: "https://b.test/y", content: "two" },
    ]);
  });

  it("maps Tavily search results", async () => {
    mocks.fetch.mockResolvedValueOnce(
      jsonResponse({
        results: [{ title: "A", url: "https://a.test/x", content: "one" }],
      }),
    );
    expect(await tavilySearch("q", 5, "k")).toEqual([
      { title: "A", domain: "a.test", url: "https://a.test/x", content: "one" },
    ]);
  });

  it("caps Tavily max_results at the API's twenty", async () => {
    mocks.fetch.mockResolvedValueOnce(jsonResponse({ results: [] }));
    await tavilySearch("q", 100, "k");
    expect(JSON.parse(lastInit().body).max_results).toBe(20);
  });

  it("maps a custom HTTP body through a dot path and field names", async () => {
    mocks.fetch.mockResolvedValueOnce(
      jsonResponse({
        data: {
          web: [{ headline: "A", link: "https://a.test/x", snippet: "one" }],
        },
      }),
    );
    const sources = await httpSearch(
      "cats",
      5,
      {
        url: "https://api.test/search",
        resultsPath: "data.web",
        titleField: "headline",
        urlField: "link",
        contentField: "snippet",
      },
      "k",
    );
    expect(sources).toEqual([
      { title: "A", domain: "a.test", url: "https://a.test/x", content: "one" },
    ]);
    const [url, init] = mocks.fetch.mock.calls[0] ?? [];
    expect(url).toBe("https://api.test/search");
    expect(init).toMatchObject({
      method: "POST",
      headers: { Authorization: "Bearer k" },
    });
    expect(JSON.parse((init as { body: string }).body)).toMatchObject({
      query: "cats",
      limit: 5,
    });
  });

  it("substitutes a {query} template as a keyless GET", async () => {
    mocks.fetch.mockResolvedValueOnce(
      jsonResponse({
        results: [{ title: "A", url: "https://a.test/x", content: "one" }],
      }),
    );
    await httpSearch(
      "cats",
      5,
      { url: "https://api.test/search?q={query}&n={limit}" },
      null,
    );
    const [url, init] = mocks.fetch.mock.calls[0] ?? [];
    expect(url).toBe("https://api.test/search?q=cats&n=5");
    expect(init).toMatchObject({ method: "GET" });
  });

  it("reads a Firecrawl scrape as markdown", async () => {
    mocks.fetch.mockResolvedValueOnce(
      jsonResponse({
        data: {
          markdown: "# Body",
          metadata: { title: "Thread", sourceURL: "https://a.test/x" },
        },
      }),
    );
    expect(await firecrawlExtract("https://a.test/x", "k")).toEqual({
      url: "https://a.test/x",
      title: "Thread",
      domain: "a.test",
      markdown: "# Body",
    });
  });

  it("reads a Tavily extract raw_content and names the host", async () => {
    mocks.fetch.mockResolvedValueOnce(
      jsonResponse({
        results: [{ url: "https://a.test/x", raw_content: "Body" }],
      }),
    );
    expect(await tavilyExtract("https://a.test/x", "k")).toEqual({
      url: "https://a.test/x",
      title: "a.test",
      domain: "a.test",
      markdown: "Body",
    });
  });

  it("strips a trailing SearXNG slash and slices to the limit", async () => {
    mocks.fetch.mockResolvedValueOnce(
      jsonResponse({
        results: [
          { title: "A", url: "https://a.test/x", content: "one" },
          { title: "B", url: "https://b.test/y", content: "two" },
        ],
      }),
    );
    const sources = await searxngSearch("q", 1, "https://searx.test/");
    expect(sources).toHaveLength(1);
    expect(mocks.fetch.mock.calls[0]?.[0]).toBe(
      "https://searx.test/search?q=q&format=json",
    );
  });

  it("clamps a Firecrawl limit to forty", async () => {
    mocks.fetch.mockResolvedValueOnce(jsonResponse({ data: [] }));
    await firecrawlSearch("q", 100, "k");
    expect(JSON.parse(lastInit().body).limit).toBe(40);
  });

  it("reads a Firecrawl v2 title array", async () => {
    mocks.fetch.mockResolvedValueOnce(
      jsonResponse({
        data: {
          markdown: "# Body",
          metadata: { title: ["Thread", "Alt"], sourceURL: "https://a.test/x" },
        },
      }),
    );
    const page = await firecrawlExtract("https://a.test/x", "k");
    expect(page.title).toBe("Thread");
    expect(mocks.fetch.mock.calls[0]?.[0]).toBe(
      "https://api.firecrawl.dev/v2/scrape",
    );
  });

  it("surfaces a Tavily failed_results reason", async () => {
    mocks.fetch.mockResolvedValueOnce(
      jsonResponse({
        results: [],
        failed_results: [{ url: "https://a.test/x", error: "blocked" }],
      }),
    );
    await expect(tavilyExtract("https://a.test/x", "k")).rejects.toThrow(
      /blocked/,
    );
  });

  it("guards a malformed Tavily result url", async () => {
    mocks.fetch.mockResolvedValueOnce(
      jsonResponse({ results: [{ url: "not a url", raw_content: "Body" }] }),
    );
    const page = await tavilyExtract("https://a.test/x", "k");
    expect(page.url).toBe("https://a.test/x");
    expect(page.markdown).toBe("Body");
  });

  it("keeps a string error detail from the provider", async () => {
    mocks.fetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: "Invalid API key" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      }),
    );
    await expect(tavilySearch("q", 5, "k")).rejects.toThrow(
      /HTTP 401: Invalid API key/,
    );
  });

  it("times out a hung request instead of stalling the chain", async () => {
    mocks.fetch.mockImplementationOnce(
      (_url: string, init: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () =>
            reject(new Error("aborted")),
          );
        }),
    );
    await expect(
      requestJson("https://hung.test", { timeoutMs: 5 }),
    ).rejects.toThrow(/timeout/);
  });

  it("rejects a custom HTTP body without the configured array", async () => {
    mocks.fetch.mockResolvedValueOnce(jsonResponse({ unexpected: true }));
    await expect(
      httpSearch("cats", 5, { url: "https://api.test/search" }, null),
    ).rejects.toThrow(/unexpected response shape/);
  });
});
