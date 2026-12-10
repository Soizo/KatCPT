/** A user's own SearXNG instance. The JSON format must be enabled on the
 * instance (search.formats); the app only reads its results. SearXNG has no
 * page-extract API, so this source offers search alone. */

import {
  capSources,
  clampLimit,
  mapSources,
  type WebSource,
} from "./exa-search";
import { requestJson } from "./search-http";

export const searxngSearch = async (
  query: string,
  requested: unknown,
  baseUrl: string,
): Promise<WebSource[]> => {
  const text = query.trim();
  if (!text) return [];
  const limit = clampLimit(requested);
  const base = baseUrl.trim().replace(/\/+$/, "");
  const data = await requestJson<{
    results?: { title?: string; url?: string; content?: string }[];
  }>(`${base}/search?q=${encodeURIComponent(text)}&format=json`);
  return capSources(mapSources(data.results ?? []).slice(0, limit));
};
