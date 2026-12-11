/** Search-source regressions: capability resolution (which sources can extract
 * a page, which need a key or URL), the per-source response mapping, and the
 * limit clamps. Keys and fetch are mocked like the other store/search tests. */

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), invoke: vi.fn() }));

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: mocks.fetch }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

import { seed } from "./defaults";
import { httpSearch } from "./search-custom";
import { firecrawlExtract, firecrawlSearch } from "./search-firecrawl";
import { requestJson } from "./search-http";
import { resolveSearchProvider } from "./search-provider";
import { searxngSearch } from "./search-searxng";
import { tavilyExtract, tavilySearch } from "./search-tavily";
import { setCache } from "./user-data-state";
import type { SearchPrefs } from "./user-data";

const keychain = new Map<string, string>();

const jsonResponse = (data: unknown) =>
  new Response(JSON.stringify(data), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const setSearch = (search: SearchPrefs) => {
  const data = seed();
  data.profiles[0].prefs.search = search;
  setCache(data);
};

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
  setSearch({ provider: "exa" });
});

describe("resolveSearchProvider", () => {
  it("keeps the keyless Exa default with a page extract", async () => {
    const provider = await resolveSearchProvider();
    expect(provider.extract).toBeTypeOf("function");
    // No key stored, so no REST call is made just to resolve.
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("upgrades Exa to the REST API when a key is stored", async () => {
    keychain.set("search-default-exa", "k");
    mocks.fetch.mockResolvedValueOnce(jsonResponse({ results: [] }));
    const provider = await resolveSearchProvider();
    await provider.search("cats", 5);
    expect(mocks.fetch.mock.calls[0]?.[0]).toBe("https://api.exa.ai/search");
    expect(provider.extract).toBeTypeOf("function");
  });

  it("requires a Firecrawl key and exposes search plus extract", async () => {
    setSearch({ provider: "firecrawl" });
    await expect(resolveSearchProvider()).rejects.toThrow(/needs an API key/);

    keychain.set("search-default-firecrawl", "k");
    mocks.fetch.mockResolvedValueOnce(jsonResponse({ data: [] }));
    const provider = await resolveSearchProvider();
    expect(provider.extract).toBeTypeOf("function");
    await provider.search("cats", 5);
    expect(mocks.fetch.mock.calls[0]?.[0]).toBe(
      "https://api.firecrawl.dev/v2/search",
    );
  });

  it("caps Tavily max_results at the API's twenty", async () => {
    setSearch({ provider: "tavily" });
    keychain.set("search-default-tavily", "k");
    mocks.fetch.mockResolvedValueOnce(jsonResponse({ results: [] }));
    const provider = await resolveSearchProvider();
    await provider.search("cats", 100);
    expect(JSON.parse(lastInit().body).max_results).toBe(20);
  });

  it("searches SearXNG without an extract capability", async () => {
    setSearch({ provider: "searxng", searxngUrl: "https://searx.test" });
    mocks.fetch.mockResolvedValueOnce(jsonResponse({ results: [] }));
    const provider = await resolveSearchProvider();
    expect(provider.extract).toBeUndefined();
    await provider.search("cats", 5);
    expect(mocks.fetch.mock.calls[0]?.[0]).toBe(
      "https://searx.test/search?q=cats&format=json",
    );
  });

  it("requires a SearXNG URL", async () => {
    setSearch({ provider: "searxng" });
    await expect(resolveSearchProvider()).rejects.toThrow(/needs a URL/);
  });

  it("gives custom HTTP and MCP sources no extract", async () => {
    setSearch({ provider: "http", http: { url: "https://api.test/search" } });
    expect((await resolveSearchProvider()).extract).toBeUndefined();

    setSearch({ provider: "mcp", mcp: { url: "https://mcp.test" } });
    expect((await resolveSearchProvider()).extract).toBeUndefined();

    setSearch({ provider: "mcp" });
    await expect(resolveSearchProvider()).rejects.toThrow(/needs a URL/);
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
