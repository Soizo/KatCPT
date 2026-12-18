/** Monochrome search-source marks, same sprite mechanism as provider-icons.ts.
 * The four real vendors ship a brand logo, vendored in
 * search-icons/sprite.svg (see its README for provenance); every symbol
 * paints in `currentColor`, so the mark follows the surrounding text color.
 * The custom kinds (HTTP endpoint, MCP server) have no brand and keep
 * lucide's generic marks, resolved in search-provider-icon.tsx. */

import type { SearchProviderId } from "./user-data-schema";

/** Kinds with a same-named symbol in search-icons/sprite.svg. */
export const SEARCH_BRAND_KINDS = [
  "exa",
  "firecrawl",
  "tavily",
  "searxng",
] as const;

/** Custom kinds, rendered with lucide's generic control icons. */
export const SEARCH_GENERIC_KINDS = ["http", "mcp"] as const;

export type SearchGenericKind = (typeof SEARCH_GENERIC_KINDS)[number];

/** The sprite symbol for a search kind, or null when it has no brand mark. */
export const searchProviderIconId = (kind: SearchProviderId): string | null =>
  (SEARCH_BRAND_KINDS as readonly SearchProviderId[]).includes(kind)
    ? kind
    : null;
