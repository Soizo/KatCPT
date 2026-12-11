/** The web search and page-reading source abstraction. One adapter per
 * source instance; resolveSearchChain walks the active profile's enabled
 * sources in chain order and pairs each with its adapter (or the reason it
 * cannot serve). searchWithChain tries them in order until one answers;
 * an empty answer is a legitimate answer and stops the chain. extract stays
 * optional: a source that cannot read pages simply omits it, and webfetch
 * walks the same chain after its local read. FetchedPage is a type-only
 * import so the adapters never create a runtime cycle back through webfetch. */

import {
  extractExaRest,
  fetchPageViaExa,
  searchExaRest,
  searchWeb,
  type WebSource,
} from "./exa-search";
import { errorMessage } from "./error-message";
import i18n from "./i18n";
import { getProviderKey } from "./provider-keys";
import { firecrawlExtract, firecrawlSearch } from "./search-firecrawl";
import { httpSearch, mcpSearch } from "./search-custom";
import { searxngSearch } from "./search-searxng";
import { tavilyExtract, tavilySearch } from "./search-tavily";
import { activeProfile, readUserData } from "./user-data-state";
import type { SearchSource } from "./user-data-schema";
import type { FetchedPage } from "./webfetch";

export type { WebSource };

export type SearchProvider = {
  search(query: string, limit?: number): Promise<WebSource[]>;
  extract?(url: string): Promise<FetchedPage>;
};

/** One chain step: the adapter, or why this source cannot serve right now. */
export type ChainEntry = {
  label: string;
  provider: SearchProvider | null;
  reason?: string;
};

export const sourceLabel = (source: SearchSource): string =>
  source.name?.trim() || i18n.t(`search.provider.${source.kind}`);

const needKey = (source: SearchSource) =>
  new Error(i18n.t("search.needKey", { provider: sourceLabel(source) }));
const needUrl = (source: SearchSource) =>
  new Error(i18n.t("search.needUrl", { provider: sourceLabel(source) }));

/** The keyless Exa default stays exactly as it was; a stored key upgrades it
 * to the REST API. Every other source needs its key or URL configured. */
const adapterFor = async (
  source: SearchSource,
  scope: string,
): Promise<SearchProvider> => {
  const key = source.keyRef
    ? await getProviderKey(source.keyRef).catch(() => null)
    : null;
  switch (source.kind) {
    case "exa":
      return key
        ? {
            search: (query, limit) => searchExaRest(query, limit, key),
            extract: (url) => extractExaRest(url, key),
          }
        : {
            search: (query, limit) => searchWeb(query, limit, scope),
            extract: (url) => fetchPageViaExa(url),
          };
    case "firecrawl":
      if (!key) throw needKey(source);
      return {
        search: (query, limit) => firecrawlSearch(query, limit, key),
        extract: (url) => firecrawlExtract(url, key),
      };
    case "tavily":
      if (!key) throw needKey(source);
      return {
        search: (query, limit) => tavilySearch(query, limit, key),
        extract: (url) => tavilyExtract(url, key),
      };
    case "searxng":
      if (!source.url) throw needUrl(source);
      return {
        search: (query, limit) => searxngSearch(query, limit, source.url!),
      };
    case "http":
      if (!source.url) throw needUrl(source);
      return {
        search: (query, limit) =>
          httpSearch(query, limit, { url: source.url!, ...source.fields }, key),
      };
    case "mcp":
      if (!source.url) throw needUrl(source);
      return {
        search: (query, limit) =>
          mcpSearch(query, limit, source.url!, source.tool),
      };
  }
};

/** Enabled sources in try order, each with its adapter or its skip reason.
 * A misconfigured source never throws here: the chain records the reason and
 * moves on, so one broken entry cannot take the whole search down. */
export const resolveSearchChain = async (): Promise<ChainEntry[]> => {
  const profile = activeProfile(readUserData());
  const entries: ChainEntry[] = [];
  for (const source of profile.prefs.search.sources) {
    if (!source.enabled) continue;
    const label = sourceLabel(source);
    try {
      entries.push({ label, provider: await adapterFor(source, profile.id) });
    } catch (e) {
      entries.push({ label, provider: null, reason: errorMessage(e) });
    }
  }
  return entries;
};

const noSources = () => new Error(i18n.t("search.noSources"));

/** One model-facing search over the chain. Errors and quota answers fall
 * through to the next source; an empty result set is an answer, not a
 * failure. onAttempt reports each try for the transient progress line. */
export const searchWithChain = async (
  query: string,
  limit?: number,
  onAttempt?: (label: string) => void,
): Promise<WebSource[]> => {
  const chain = await resolveSearchChain();
  if (!chain.length) throw noSources();
  const reasons: string[] = [];
  for (const entry of chain) {
    if (!entry.provider) {
      reasons.push(`${entry.label}: ${entry.reason}`);
      continue;
    }
    onAttempt?.(entry.label);
    try {
      return await entry.provider.search(query, limit);
    } catch (e) {
      reasons.push(`${entry.label}: ${errorMessage(e)}`);
    }
  }
  throw new Error(reasons.join("; "));
};
