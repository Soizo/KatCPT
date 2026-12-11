/** Tavily search and extract. Search returns ranked results with a content
 * snippet; extract turns URLs into markdown for the webfetch fallback. The
 * key rides in the body (legacy) and the Bearer header (current). */

import type { FetchedPage } from "./webfetch";
import {
  capSources,
  clampLimit,
  mapSources,
  type WebSource,
} from "./exa-search";
import i18n from "./i18n";
import { requestJson } from "./search-http";

const API = "https://api.tavily.com";
/** Tavily rejects max_results above 20, below the app's 40-source ceiling. */
const TAVILY_MAX_RESULTS = 20;

export const tavilySearch = async (
  query: string,
  requested: unknown,
  key: string,
): Promise<WebSource[]> => {
  const text = query.trim();
  if (!text) return [];
  const limit = Math.min(clampLimit(requested), TAVILY_MAX_RESULTS);
  const data = await requestJson<{
    results?: { title?: string; url?: string; content?: string }[];
  }>(`${API}/search`, {
    headers: { Authorization: `Bearer ${key}` },
    body: { query: text, max_results: limit, api_key: key },
  });
  return capSources(mapSources(data.results ?? []).slice(0, limit));
};

export const tavilyExtract = async (
  url: string,
  key: string,
): Promise<FetchedPage> => {
  const data = await requestJson<{
    results?: { url?: string; raw_content?: string }[];
    failed_results?: { url?: string; error?: string }[];
  }>(`${API}/extract`, {
    headers: { Authorization: `Bearer ${key}` },
    body: { urls: [url], api_key: key },
  });
  const result = data.results?.[0];
  // A failed extract carries the provider's own reason; losing it would
  // leave the fallback chain with a bare "no readable text".
  if (!result)
    throw new Error(
      data.failed_results?.[0]?.error || i18n.t("webSearch.failed"),
    );
  const markdown = result.raw_content ?? "";
  // Extract returns no title; the host names the page until one is parsed.
  let parsed: URL;
  try {
    parsed = new URL(result.url || url);
  } catch {
    parsed = new URL(url);
  }
  return {
    url: parsed.href,
    title: parsed.hostname,
    domain: parsed.hostname,
    markdown,
  };
};
