# Twemoji Clean provenance

Vendored from the owner's font build repository,
<https://github.com/soizo/twemoji-fonts> (weekly automated builds of
[jdecked/twemoji](https://github.com/jdecked/twemoji) with clean character
mappings). The woff2 is committed here so the app builds offline; it is
byte-identical to `TwemojiCleanSbix.woff2` in the release below.

- Release: `v17.0.3-b6b55fef1e86-font-6884049785f7`
  (<https://github.com/soizo/twemoji-fonts/releases/tag/v17.0.3-b6b55fef1e86-font-6884049785f7>)
- Artifact: `TwemojiCleanSbix.woff2`, the sbix build of the font
- Upstream: jdecked/twemoji `v17.0.3`, commit `b6b55fef1e8636b540a6d016a4729ca8cdf2e60b`
- Unicode 17.0, 4009 glyphs as 128-ppem PNG strikes, with the coverage,
  metrics and artwork placement of the COLRv0 build
- `TwemojiClean.woff2` SHA-256:
  `f5e7137e92eefb74816c2f9d1606edbe64effc3f05517fddbcb64315d71c629e`

Licenses: emoji artwork CC-BY-4.0 (Twitter, Inc. and contributors); upstream
Twemoji code MIT; the font build code in soizo/twemoji-fonts is UNLICENSED.
See the repository's `NOTICE.md` and `dist/LICENSE-GRAPHICS` for the full
texts.

The 30 Twemoji SVG files in `public/avatars/twemoji/` are vendored unchanged
from the same jdecked/twemoji release (CC-BY-4.0 artwork) for agent avatars.
