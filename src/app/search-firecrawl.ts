/** Firecrawl search and scrape. Search returns ranked web results; scrape
 * turns one URL into markdown for the webfetch fallback. Both ride the v1
 * REST API with a Bearer key from the keychain. */

import type { FetchedPage } from "./webfetch";
import {
  capSources,
  clampLimit,
  mapSources,
  type WebSource,
} from "./exa-search";
import { requestJson } from "./search-http";

const API = "https://api.firecrawl.dev/v1";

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
    // v1 returns the rows directly; v2 nests them under data.web.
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
      metadata?: { title?: string; sourceURL?: string };
    };
  }>(`${API}/scrape`, {
    headers: { Authorization: `Bearer ${key}` },
    body: { url, formats: ["markdown"] },
  });
  const markdown = data.data?.markdown ?? "";
  const source = data.data?.metadata?.sourceURL || url;
  const parsed = new URL(source);
  return {
    url: parsed.href,
    title: data.data?.metadata?.title?.trim() || parsed.hostname,
    domain: parsed.hostname,
    markdown,
  };
};
