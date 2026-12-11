/** User-pointed custom sources: a plain HTTP search API and a custom MCP
 * search server. The HTTP source maps its JSON onto sources through a dot
 * path and field names; the MCP source speaks the same protocol as the
 * keyless Exa default and parses its text the same way. Neither extracts
 * pages, so webfetch keeps its local read for these sources. */

import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  capSources,
  clampLimit,
  mapSources,
  parseExaText,
  type WebSource,
} from "./exa-search";
import i18n from "./i18n";
import { resilientFetch } from "./model-run";
import { requestJson } from "./search-http";

/** Read a dot path ("data.web") out of a parsed JSON body. */
const pathValue = (root: unknown, path: string): unknown =>
  path
    .split(".")
    .reduce<unknown>(
      (acc, key) =>
        acc && typeof acc === "object"
          ? (acc as Record<string, unknown>)[key]
          : undefined,
      root,
    );

export type HttpSearchPrefs = {
  url: string;
  resultsPath?: string;
  titleField?: string;
  urlField?: string;
  contentField?: string;
};

/** A custom HTTP search API. A `{query}` (and optional `{limit}`) placeholder
 * in the URL makes it a GET template; otherwise the query rides a JSON POST
 * body. The key, when stored, is sent as a Bearer header. */
export const httpSearch = async (
  query: string,
  requested: unknown,
  prefs: HttpSearchPrefs,
  key: string | null,
): Promise<WebSource[]> => {
  const text = query.trim();
  if (!text) return [];
  const limit = clampLimit(requested);
  const headers: Record<string, string> = key
    ? { Authorization: `Bearer ${key}` }
    : {};
  const data = prefs.url.includes("{query}")
    ? await requestJson<unknown>(
        prefs.url
          .replace(/\{query\}/g, encodeURIComponent(text))
          .replace(/\{limit\}/g, String(limit)),
        { method: "GET", headers },
      )
    : await requestJson<unknown>(prefs.url, {
        headers,
        body: { query: text, limit },
      });
  const rows = pathValue(data, prefs.resultsPath?.trim() || "results");
  // A 200 whose body does not carry the configured array is a broken
  // mapping, not an empty answer: the chain should try the next source.
  if (!Array.isArray(rows)) throw new Error("unexpected response shape");
  const titleField = prefs.titleField?.trim() || "title";
  const urlField = prefs.urlField?.trim() || "url";
  const contentField = prefs.contentField?.trim() || "content";
  return capSources(
    mapSources(
      rows.map((row) => ({
        title: pathValue(row, titleField),
        url: pathValue(row, urlField),
        content: pathValue(row, contentField),
      })),
    ).slice(0, limit),
  );
};

const DEFAULT_MCP_TOOL = "web_search_exa";
const MCP_TIMEOUT_MS = 90_000;
/** One client per server URL; a chain with several MCP sources must not
 * tear down and re-handshake each other's sessions on every call. */
const MCP_CACHE_LIMIT = 4;

const cached = new Map<string, Client>();

/** Load the SDK only when a custom MCP search runs, and keep one client per
 * server URL so a repeat query does not pay for a fresh handshake. */
const connectMcp = async (url: string): Promise<Client> => {
  const hit = cached.get(url);
  if (hit) return hit;
  const [{ Client }, { StreamableHTTPClientTransport }] = await Promise.all([
    import("@modelcontextprotocol/sdk/client/index.js"),
    import("@modelcontextprotocol/sdk/client/streamableHttp.js"),
  ]);
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    // Same resilient transport as the keyless Exa default: offline waits and
    // transient retries apply to a custom MCP source too.
    fetch: resilientFetch as unknown as (
      url: string | URL,
      init?: RequestInit,
    ) => Promise<Response>,
  });
  const client = new Client({ name: "KatCPT", version: "1" });
  await client.connect(transport);
  cached.set(url, client);
  while (cached.size > MCP_CACHE_LIMIT) {
    const oldest = cached.keys().next().value;
    if (oldest === undefined) break;
    const evicted = cached.get(oldest);
    cached.delete(oldest);
    await evicted?.close().catch(() => {});
  }
  return client;
};

const dropMcp = async (url: string) => {
  const client = cached.get(url);
  if (!client) return;
  cached.delete(url);
  await client.close().catch(() => {});
};

type ToolResult = {
  content?: { type?: string; text?: string }[];
  isError?: boolean;
};

/** A custom MCP server may answer with Exa-style text or with JSON rows. */
const jsonRows = (
  raw: string,
): { title?: unknown; url?: unknown; content?: unknown }[] => {
  try {
    const data = JSON.parse(raw) as { results?: unknown } | unknown[];
    const rows = Array.isArray(data) ? data : data.results;
    return Array.isArray(rows)
      ? (rows as { title?: unknown; url?: unknown; content?: unknown }[])
      : [];
  } catch {
    return [];
  }
};

export const mcpSearch = async (
  query: string,
  requested: unknown,
  url: string,
  tool?: string,
): Promise<WebSource[]> => {
  const text = query.trim();
  if (!text) return [];
  const limit = clampLimit(requested);
  const name = tool?.trim() || DEFAULT_MCP_TOOL;
  const call = async (client: Client): Promise<string> => {
    // Exa's arg shape is hardcoded; a custom MCP tool with other parameter names cannot work until args are configurable (ROADMAP).
    const result = (await client.callTool(
      { name, arguments: { query: text, numResults: limit } },
      undefined,
      { timeout: MCP_TIMEOUT_MS, maxTotalTimeout: MCP_TIMEOUT_MS },
    )) as ToolResult;
    const out =
      result.content?.find((part) => part.type === "text" && part.text)?.text ??
      "";
    if (result.isError) throw new Error(out || i18n.t("webSearch.failed"));
    return out;
  };
  let raw: string;
  try {
    raw = await call(await connectMcp(url));
  } catch {
    // A dead MCP session is worth one fresh handshake.
    await dropMcp(url);
    raw = await call(await connectMcp(url));
  }
  const parsed = parseExaText(raw);
  const sources = parsed.length ? parsed : mapSources(jsonRows(raw));
  return capSources(sources.slice(0, limit));
};
