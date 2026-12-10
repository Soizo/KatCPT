/** The web search and page-reading source abstraction. One adapter per
 * source; resolveSearchProvider reads the active profile's choice and its
 * keychain key and returns the matching adapter. extract is optional: a
 * source that cannot read pages simply omits it, and webfetch keeps its local
 * read. FetchedPage is a type-only import so the adapters never create a
 * runtime cycle back through webfetch. */

import {
  extractExaRest,
  fetchPageViaExa,
  searchExaRest,
  searchWeb,
  type WebSource,
} from "./exa-search";
import i18n from "./i18n";
import { getProviderKey, searchKeyRef } from "./provider-keys";
import { firecrawlExtract, firecrawlSearch } from "./search-firecrawl";
import { httpSearch, mcpSearch } from "./search-custom";
import { searxngSearch } from "./search-searxng";
import { tavilyExtract, tavilySearch } from "./search-tavily";
import { activeProfile, readUserData } from "./user-data-state";
import type { FetchedPage } from "./webfetch";

export type { WebSource };

export type SearchProvider = {
  search(query: string, limit?: number): Promise<WebSource[]>;
  extract?(url: string): Promise<FetchedPage>;
};

const providerName = (id: string) => i18n.t(`search.provider.${id}`);
const needKey = (id: string) =>
  new Error(i18n.t("search.needKey", { provider: providerName(id) }));
const needUrl = (id: string) =>
  new Error(i18n.t("search.needUrl", { provider: providerName(id) }));

/** The keyless Exa default stays exactly as it was; a stored key upgrades it
 * to the REST API. Every other source needs its key or URL configured. */
export const resolveSearchProvider = async (): Promise<SearchProvider> => {
  const prefs = activeProfile(readUserData()).prefs.search;
  switch (prefs.provider) {
    case "exa": {
      const key = await getProviderKey(searchKeyRef("exa")).catch(() => null);
      return key
        ? {
            search: (query, limit) => searchExaRest(query, limit, key),
            extract: (url) => extractExaRest(url, key),
          }
        : {
            search: (query, limit) => searchWeb(query, limit),
            extract: (url) => fetchPageViaExa(url),
          };
    }
    case "firecrawl": {
      const key = await getProviderKey(searchKeyRef("firecrawl")).catch(
        () => null,
      );
      if (!key) throw needKey("firecrawl");
      return {
        search: (query, limit) => firecrawlSearch(query, limit, key),
        extract: (url) => firecrawlExtract(url, key),
      };
    }
    case "tavily": {
      const key = await getProviderKey(searchKeyRef("tavily")).catch(
        () => null,
      );
      if (!key) throw needKey("tavily");
      return {
        search: (query, limit) => tavilySearch(query, limit, key),
        extract: (url) => tavilyExtract(url, key),
      };
    }
    case "searxng": {
      const base = prefs.searxngUrl;
      if (!base) throw needUrl("searxng");
      return { search: (query, limit) => searxngSearch(query, limit, base) };
    }
    case "http": {
      const http = prefs.http;
      if (!http?.url) throw needUrl("http");
      const key = await getProviderKey(searchKeyRef("http")).catch(() => null);
      return { search: (query, limit) => httpSearch(query, limit, http, key) };
    }
    case "mcp": {
      const mcp = prefs.mcp;
      if (!mcp?.url) throw needUrl("mcp");
      return {
        search: (query, limit) => mcpSearch(query, limit, mcp.url, mcp.tool),
      };
    }
  }
};
