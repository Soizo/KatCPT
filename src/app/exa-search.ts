/** Web search and page reading through Exa's hosted MCP server. The app
 * speaks the protocol directly instead of going through the managed OpenCode
 * instance: OpenCode's Exa plugin hardcodes eight results and its route has no
 * count parameter. The keyless endpoint needs no API key; a custom fetch keeps
 * the request on Tauri's IPC bridge, so the webview CSP never sees the HTTPS
 * call. The free endpoint is rate limited, so calls are serialized and a 429
 * starts a short cooldown instead of letting the model hammer it. */

import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import i18n from "./i18n";
import { resilientFetch } from "./model-run";
import { requestJson } from "./search-http";

const ENDPOINT = "https://mcp.exa.ai/mcp";
const SEARCH_TOOL = "web_search_exa";
const FETCH_TOOL = "web_fetch_exa";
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
/** The fallback page read keeps the same budget as the local extractor. */
const MAX_FETCH_CHARS = 8_000;
/** Parallel tool calls would otherwise all reach Exa at once. */
const CALL_GAP_MS = 300;
/** A provider 429 is a quota answer; retrying inside the same turn only
 * deepens it, so every call fails fast for this long. */
const RATE_LIMIT_COOLDOWN_MS = 60_000;

/** A source as the model reads it and the element shows it. */
export type WebSource = {
  title: string;
  domain: string;
  url: string;
  content: string;
};

/** One page read through Exa's crawler, shaped like the local extractor's
 * result so the webfetch fallback can return it unchanged. */
export type ExaPage = {
  title: string;
  domain: string;
  url: string;
  markdown: string;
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
      // The transport expects the standard fetch shape; resilientFetch rides
      // Tauri's IPC (bypassing the page CSP) and waits for an initial offline
      // connection without replaying an already-sent POST.
      // A 429 arrives as a response, so the quota cooldown below still owns it.
      fetch: resilientFetch as unknown as (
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
 * trigger the reconnect retry. The SDK exposes the HTTP status as `code`, and
 * some transports only surface it in the message. */
export const isRateLimit = (error: unknown): boolean => {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 429) return true;
  return (
    error instanceof Error &&
    (/\b429\b/.test(error.message) || /rate limit/i.test(error.message))
  );
};

/** The model reads this text; it must stop instead of retrying the same turn. */
const rateLimitError = () =>
  new Error(
    "Exa's free rate limit is exhausted. Do not retry in this turn; use the sources you already have.",
  );

let blockedUntil = 0;
let queue: Promise<unknown> = Promise.resolve();
let nextCallAt = 0;

/** Serialize provider calls so a step with several parallel tool calls cannot
 * burst through the free endpoint. A call that waited for a slot still starts
 * promptly; the gap only spaces the starts. */
const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
  const run = queue.then(async () => {
    const wait = nextCallAt - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    nextCallAt = Date.now() + CALL_GAP_MS;
    return task();
  });
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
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
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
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

/** Map arbitrary JSON rows onto sources: only an http(s) URL may become the
 * anchor the app opens, the domain comes from that URL, and one row per URL
 * survives. Shared by every JSON-speaking search adapter. */
export const mapSources = (
  rows: readonly { title?: unknown; url?: unknown; content?: unknown }[],
): WebSource[] => {
  const records = new Map<string, WebSource>();
  for (const row of rows) {
    const url = typeof row.url === "string" ? row.url.trim() : "";
    if (!url) continue;
    let domain: string;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      domain = parsed.hostname;
    } catch {
      continue;
    }
    const rawTitle = typeof row.title === "string" ? row.title.trim() : "";
    const content = typeof row.content === "string" ? row.content : "";
    if (!records.has(url))
      records.set(url, { title: rawTitle || url, domain, url, content });
  }
  return [...records.values()];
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

const callOnce = async (
  target: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<string> => {
  const result = (await target.callTool({ name, arguments: args }, undefined, {
    timeout: REQUEST_TIMEOUT_MS,
    maxTotalTimeout: REQUEST_TIMEOUT_MS,
  })) as ToolResult;
  const text =
    result.content?.find((part) => part.type === "text" && part.text)?.text ??
    "";
  if (result.isError) throw new Error(text || i18n.t("webSearch.failed"));
  return text;
};

/** One provider call, serialized, with the one reconnect a dead MCP session
 * gets. A 429 sets a cooldown and fails fast for the rest of the turn. */
const requestTool = async (
  name: string,
  args: Record<string, unknown>,
): Promise<string> => {
  if (Date.now() < blockedUntil) throw rateLimitError();
  return enqueue(async () => {
    // A parallel call may have queued before the 429 that opened the
    // cooldown; do not let it reach the provider after the fact.
    if (Date.now() < blockedUntil) throw rateLimitError();
    try {
      return await callOnce(await connect(), name, args);
    } catch (error) {
      if (isRateLimit(error)) {
        blockedUntil = Date.now() + RATE_LIMIT_COOLDOWN_MS;
        throw rateLimitError();
      }
      // A dead MCP session (server restart, expired session id) is worth one
      // fresh handshake; a provider failure would just repeat itself.
      await resetConnection();
      try {
        return await callOnce(await connect(), name, args);
      } catch (next) {
        if (isRateLimit(next)) {
          blockedUntil = Date.now() + RATE_LIMIT_COOLDOWN_MS;
          throw rateLimitError();
        }
        throw next;
      }
    }
  });
};

const callSearch = async (
  query: string,
  count: number,
): Promise<WebSource[]> => {
  const text = await requestTool(SEARCH_TOOL, { query, numResults: count });
  return parseExaText(text);
};

/** The text after Exa's `# title` and `URL:` header is the page body. */
export const parseExaPage = (text: string, fallbackUrl: string): ExaPage => {
  const rawUrl = /^URL:\s*(\S+)\s*$/m.exec(text)?.[1];
  const candidate = rawUrl && /^https?:/i.test(rawUrl) ? rawUrl : fallbackUrl;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    parsed = new URL(fallbackUrl);
  }
  const heading = /^#\s+(.+)$/m.exec(text)?.[1]?.trim();
  return {
    title: heading || parsed.hostname,
    domain: parsed.hostname,
    url: parsed.href,
    markdown: text
      .replace(/^#\s+.+\r?\n/, "")
      .replace(/^URL:\s*.+\r?\n?/, "")
      .trim(),
  };
};

/** Read a page through Exa's crawler. This is the fallback for pages the
 * local extractor cannot read, including Cloudflare challenges. */
export const fetchPageViaExa = async (url: string): Promise<ExaPage> => {
  const text = await requestTool(FETCH_TOOL, {
    urls: [url],
    maxCharacters: MAX_FETCH_CHARS,
  });
  if (!text.trim()) throw new Error(i18n.t("webSearch.failed"));
  return parseExaPage(text, url);
};

/** One model-facing search. The first call returns `limit` new sources;
 * repeating the same query returns the next batch until Exa's 100-source
 * ceiling, then the model has to refine the query. The cursor is scoped per
 * profile so two profiles never share a seen-set or a pool. */
export const searchWeb = async (
  query: string,
  requested?: unknown,
  scope = "default",
): Promise<WebSource[]> => {
  const text = query.trim();
  if (!text) return [];
  const limit = clampLimit(requested);
  const key = `${scope}:${text.toLowerCase()}`;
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
      sources = await callSearch(text, limit);
      cursor.pool = sources;
    } else if (!cursor.poolComplete) {
      // A repeat asks for the whole query pool so later rounds can be served
      // locally; only one extra provider call per query.
      sources = await callSearch(text, MAX_PER_QUERY);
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
 * the copy handed to the model is capped. Shared by every search adapter. */
export const capSources = (sources: readonly WebSource[]): WebSource[] => {
  if (sources.length === 0) return [];
  const share = Math.max(300, Math.floor(MAX_RESULT_CHARS / sources.length));
  const perSource = Math.min(MAX_SOURCE_CHARS, share);
  return sources.map((source) =>
    source.content.length > perSource
      ? { ...source, content: `${source.content.slice(0, perSource)}…` }
      : source,
  );
};

const EXA_API = "https://api.exa.ai";

/** Keyed Exa search over REST: the same highlight excerpts the keyless MCP
 * mode returns, without the anonymous rate limit or the per-query cursor. */
export const searchExaRest = async (
  query: string,
  requested: unknown,
  key: string,
): Promise<WebSource[]> => {
  const text = query.trim();
  if (!text) return [];
  const limit = clampLimit(requested);
  const data = await requestJson<{
    results?: {
      title?: string;
      url?: string;
      highlights?: string[];
      text?: string;
    }[];
  }>(`${EXA_API}/search`, {
    headers: { "x-api-key": key },
    body: { query: text, numResults: limit, contents: { highlights: true } },
  });
  const rows = (data.results ?? []).map((result) => ({
    title: result.title,
    url: result.url,
    content: Array.isArray(result.highlights)
      ? result.highlights.join("\n")
      : (result.text ?? ""),
  }));
  return capSources(mapSources(rows).slice(0, limit));
};

/** Keyed Exa page read over REST: the crawler behind the keyless MCP fetch,
 * shaped like the local extractor's result for the webfetch fallback. */
export const extractExaRest = async (
  url: string,
  key: string,
): Promise<ExaPage> => {
  const data = await requestJson<{
    results?: { title?: string; url?: string; text?: string }[];
  }>(`${EXA_API}/contents`, {
    headers: { "x-api-key": key },
    body: { urls: [url], text: true },
  });
  const result = data.results?.[0];
  const markdown = result?.text ?? "";
  if (!markdown.trim()) throw new Error(i18n.t("webSearch.failed"));
  let parsed: URL;
  try {
    parsed = new URL(result?.url || url);
  } catch {
    parsed = new URL(url);
  }
  return {
    title: result?.title?.trim() || parsed.hostname,
    domain: parsed.hostname,
    url: parsed.href,
    markdown,
  };
};
