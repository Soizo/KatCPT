# Search source icon sprite

[`sprite.svg`](sprite.svg) holds one monochrome symbol per branded search
source, drawn from each vendor's own logo artwork and repainted in
`currentColor` so the mark follows the surrounding text color.
`search-provider-icons.ts` resolves the source kinds to these symbols; the
custom kinds (HTTP endpoint, MCP server) have no brand and render lucide's
generic marks instead.

## Provenance

- `exa` — the Exa logo mark from exa.ai's own `icon.svg` (the white glyph,
  its tile background dropped).
- `firecrawl` — the Firecrawl flame from firecrawl.dev's `logo.svg`, single
  path, brand fill replaced with `currentColor`.
- `tavily` — the three arrows of the Tavily mark from tavily.com's
  `tavily-mark-black.svg`, kept as solid glyphs without the tile.
- `searxng` — the SearXNG magnifier from [simple-icons](https://simpleicons.org)
  (CC0-1.0), which sources it from the SearXNG project's own artwork.

Each symbol carries its own viewBox; the paths are otherwise verbatim from
the sources above. Keep the kind list in `search-provider-icons.ts` in sync
when the sprite is updated: a kind missing its symbol renders an empty
`<use>`.
