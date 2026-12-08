/** Web search through Exa's hosted MCP server. The app speaks the protocol
 * directly instead of going through the managed OpenCode instance: OpenCode's
 * Exa plugin hardcodes eight results and its route has no count parameter.
 * The keyless endpoint needs no API key; a custom fetch keeps the request on
 * Tauri's IPC bridge, so the webview CSP never sees the HTTPS call. */

import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import i18n from "./i18n";

const ENDPOINT = "https://mcp.exa.ai/mcp";
const TOOL = "web_search_exa";
const DEFAULT_LIMIT = 8;
const MAX_LIMIT = 40;
/** The model gets an excerpt per source; a page it really needs is one
 * `webfetch` away. The whole batch also has a ceiling so a 40-source request
 * cannot become a page-sized prompt by itself. */
const MAX_SOURCE_CHARS = 1_200;
const MAX_RESULT_CHARS = 12_000;
/** Exa has no pagination; one query yields at most this many sources. */
const MAX_PER_QUERY = 100;
const REQUEST_TIMEOUT_MS = 90_000;
const CURSOR_TTL_MS = 10 * 60_000;
const CURSOR_LIMIT = 8;

/** A source as the model reads it and the element shows it. */
export type WebSource = {
  title: string;
  domain: string;
  url: string;
  content: string;
};

type Cursor = {
  seen: Set<string>;
  /** The last provider response for this query, kept so the next round can be
   * served locally instead of burning another rate-limited call. */
  pool: WebSource[];
  poolComplete: boolean;
  exhausted: boolean;
  updatedAt: number;
};

let client: Client | null = null;
let connecting: Promise<Client> | null = null;

/** Load the SDK only when a search actually runs; the client is a heavy
 * dependency and most launches never touch it. */
const connect = async (): Promise<Client> => {
  if (client) return client;
  connecting ??= (async () => {
    const [{ Client }, { StreamableHTTPClientTransport }] = await Promise.all([
      import("@modelcontextprotocol/sdk/client/index.js"),
      import("@modelcontextprotocol/sdk/client/streamableHttp.js"),
    ]);
    const transport = new StreamableHTTPClientTransport(new URL(ENDPOINT), {
      // The transport expects the standard fetch shape; Tauri's plugin is a
      // drop-in that rides IPC and bypasses the page CSP.
      fetch: tauriFetch as unknown as (
        url: string | URL,
        init?: RequestInit,
      ) => Promise<Response>,
    });
    const next = new Client({ name: "KatCPT", version: "1" });
    await next.connect(transport);
    client = next;
    return next;
  })().finally(() => {
    connecting = null;
  });
  return connecting;
};

const resetConnection = async () => {
  const old = client;
  client = null;
  connecting = null;
  if (old) await old.close().catch(() => {});
};

/** A provider 429 is a quota answer, not a dead session, so it must not
 * trigger the reconnect retry. */
const isRateLimit = (error: unknown): boolean => {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 429) return true;
  return error instanceof Error && /\b429\b/.test(error.message);
};

/** Exa returns one text block of `Title / URL / Published / Highlights`
 * records separated by `---`. Parsing here keeps the model-facing shape the
 * same as the old instance route. */
export const parseExaText = (text: string): WebSource[] => {
  const records = new Map<string, WebSource>();
  for (const block of text.split(/\n\n---\n\n/)) {
    const url = block.match(/^URL:\s*(.+)$/m)?.[1]?.trim();
    if (!url) continue;
    let domain: string;
    try {
      const parsed = new URL(url);
      // A source row is an anchor the app opens externally; only a web page
      // may take that role, never another scheme.
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
        continue;
      domain = parsed.hostname;
    } catch {
      continue;
    }
    const rawTitle = block.match(/^Title:\s*(.+)$/m)?.[1]?.trim();
    const content =
      block.match(/^(?:Highlights|Text):\s*\n?([\s\S]*)$/m)?.[1]?.trim() ?? "";
    const title = rawTitle && rawTitle !== "N/A" ? rawTitle : url;
    if (!records.has(url)) records.set(url, { title, domain, url, content });
  }
  return [...records.values()];
};

/** The model asks for a count; anything over 40 is a request for the next
 * round, not one giant result set. */
export const clampLimit = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isFinite(value))
    return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Math.trunc(value)));
};

const cursors = new Map<string, Cursor>();

const pruneCursors = (now: number) => {
  for (const [key, cursor] of cursors)
    if (now - cursor.updatedAt > CURSOR_TTL_MS) cursors.delete(key);
  while (cursors.size > CURSOR_LIMIT) {
    const oldest = cursors.keys().next().value;
    if (oldest === undefined) break;
    cursors.delete(oldest);
  }
};

const cursorFor = (key: string, now: number): Cursor => {
  const current = cursors.get(key);
  if (current && now - current.updatedAt <= CURSOR_TTL_MS) {
    // Refresh insertion order so a busy query survives the size cap.
    cursors.delete(key);
    cursors.set(key, current);
    current.updatedAt = now;
    return current;
  }
  if (current) cursors.delete(key);
  const next: Cursor = {
    seen: new Set(),
    pool: [],
    poolComplete: false,
    exhausted: false,
    updatedAt: now,
  };
  cursors.set(key, next);
  return next;
};

type ToolContent = { type?: string; text?: string };
type ToolResult = { content?: ToolContent[]; isError?: boolean };

const callSearch = async (
  target: Client,
  query: string,
  count: number,
): Promise<WebSource[]> => {
  const result = (await target.callTool(
    { name: TOOL, arguments: { query, numResults: count } },
    undefined,
    { timeout: REQUEST_TIMEOUT_MS, maxTotalTimeout: REQUEST_TIMEOUT_MS },
  )) as ToolResult;
  const text =
    result.content?.find((part) => part.type === "text" && part.text)?.text ??
    "";
  if (result.isError) throw new Error(text || i18n.t("webSearch.failed"));
  return parseExaText(text);
};

const requestSearch = async (
  query: string,
  count: number,
): Promise<WebSource[]> => {
  const active = await connect();
  try {
    return await callSearch(active, query, count);
  } catch (error) {
    if (isRateLimit(error)) throw new Error(i18n.t("search.rateLimited"));
    // A dead MCP session (server restart, expired session id) is worth one
    // fresh handshake; a provider failure would just repeat itself.
    await resetConnection();
    return await callSearch(await connect(), query, count);
  }
};

/** One model-facing search. The first call returns `limit` new sources;
 * repeating the same query returns the next batch until Exa's 100-source
 * ceiling, then the model has to refine the query. */
export const searchWeb = async (
  query: string,
  requested?: unknown,
): Promise<WebSource[]> => {
  const text = query.trim();
  if (!text) return [];
  const limit = clampLimit(requested);
  const key = text.toLowerCase();
  const now = Date.now();
  pruneCursors(now);
  const cursor = cursorFor(key, now);
  if (cursor.exhausted) return [];

  const unseenInPool = cursor.pool.filter(
    (source) => !cursor.seen.has(source.url),
  );
  let sources = cursor.pool;
  if (!unseenInPool.length) {
    if (!cursor.pool.length) {
      // First round asks for exactly what the model wanted.
      sources = await requestSearch(text, limit);
      cursor.pool = sources;
    } else if (!cursor.poolComplete) {
      // A repeat asks for the whole query pool so later rounds can be served
      // locally; only one extra provider call per query.
      sources = await requestSearch(text, MAX_PER_QUERY);
      cursor.pool = sources;
      cursor.poolComplete = true;
    } else {
      cursor.exhausted = true;
      return [];
    }
  }
  if (!sources.length) {
    cursor.exhausted = true;
    return [];
  }

  const unseen = sources.filter((source) => !cursor.seen.has(source.url));
  const picked = unseen.slice(0, limit);
  for (const source of picked) cursor.seen.add(source.url);

  if (cursor.poolComplete && unseen.length <= limit) cursor.exhausted = true;
  cursor.updatedAt = Date.now();
  return capSources(picked);
};

/** A per-source cap plus a total budget, spread evenly so one huge highlight
 * cannot crowd out the other sources. The cursor keeps the full pool; only
 * the copy handed to the model is capped. */
const capSources = (sources: readonly WebSource[]): WebSource[] => {
  if (sources.length === 0) return [];
  const share = Math.max(300, Math.floor(MAX_RESULT_CHARS / sources.length));
  const perSource = Math.min(MAX_SOURCE_CHARS, share);
  return sources.map((source) =>
    source.content.length > perSource
      ? { ...source, content: `${source.content.slice(0, perSource)}…` }
      : source,
  );
};
