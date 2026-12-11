/** Firecrawl search and scrape. Search returns ranked web results; scrape
 * turns one URL into markdown for the webfetch fallback. Both ride the v2
 * REST API with a Bearer key from the keychain; v1 answered 410 Gone. */

import type { FetchedPage } from "./webfetch";
import {
  capSources,
  clampLimit,
  mapSources,
  type WebSource,
} from "./exa-search";
import { requestJson } from "./search-http";

const API = "https://api.firecrawl.dev/v2";
/** Scrape renders the page server-side; the API's own default budget is 60s. */
const SCRAPE_TIMEOUT_MS = 60_000;

type SearchRow = { title?: string; url?: string; description?: string };

export const firecrawlSearch = async (
  query: string,
  requested: unknown,
  key: string,
): Promise<WebSource[]> => {
  const text = query.trim();
  if (!text) return [];
  const limit = clampLimit(requested);
  const data = await requestJson<{
    // v2 nests the rows under data.web; a bare array stays tolerated.
    data?: SearchRow[] | { web?: SearchRow[] };
  }>(`${API}/search`, {
    headers: { Authorization: `Bearer ${key}` },
    body: { query: text, limit },
  });
  const rows = Array.isArray(data.data) ? data.data : (data.data?.web ?? []);
  return capSources(
    mapSources(
      rows.map((row) => ({
        title: row.title,
        url: row.url,
        content: row.description ?? "",
      })),
    ).slice(0, limit),
  );
};

export const firecrawlExtract = async (
  url: string,
  key: string,
): Promise<FetchedPage> => {
  const data = await requestJson<{
    data?: {
      markdown?: string;
      // v2 metadata.title may be a string or an array of strings.
      metadata?: { title?: string | string[]; sourceURL?: string };
    };
  }>(`${API}/scrape`, {
    headers: { Authorization: `Bearer ${key}` },
    body: { url, formats: ["markdown"] },
    timeoutMs: SCRAPE_TIMEOUT_MS,
  });
  const markdown = data.data?.markdown ?? "";
  const source = data.data?.metadata?.sourceURL || url;
  let parsed: URL;
  try {
    parsed = new URL(source);
  } catch {
    parsed = new URL(url);
  }
  const rawTitle = data.data?.metadata?.title;
  const title = Array.isArray(rawTitle) ? rawTitle[0] : rawTitle;
  return {
    url: parsed.href,
    title: title?.trim() || parsed.hostname,
    domain: parsed.hostname,
    markdown,
  };
};
