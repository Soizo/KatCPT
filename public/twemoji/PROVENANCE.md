# Twemoji Clean provenance

Built locally from the owner's font build repository,
<https://github.com/soizo/twemoji-fonts> (builds of
[jdecked/twemoji](https://github.com/jdecked/twemoji) with clean character
mappings, at source commit `4ffdcd0` which keeps supplementary color-fallback
bases mapped for WebKit cluster matching; not yet a published GitHub release).
The woff2 is committed here so the app builds offline; it is byte-identical to
the `TwemojiCleanSbix.woff2` produced by `python scripts/build.py` at the source
commit below.

- Source commit: `4ffdcd035dca44547159548f91e3471924a6ac6a` in `soizo/twemoji-fonts`
  (<https://github.com/soizo/twemoji-fonts/commit/4ffdcd035dca44547159548f91e3471924a6ac6a>)
- Artifact: `TwemojiCleanSbix.woff2`, the sbix build of the font
- Upstream artwork: jdecked/twemoji `v17.0.3`, commit `b6b55fef1e8636b540a6d016a4729ca8cdf2e60b`
- Unicode 17.0, 4009 glyphs as 128-ppem PNG strikes, with the metrics and
  artwork placement of the COLRv0 build
- `TwemojiClean.woff2` SHA-256:
  `6d18029b4912af42d5e09a762c67d88f645adbfc6eb8555ab2580bb05689d80e`

Licenses: emoji artwork CC-BY-4.0 (Twitter, Inc. and contributors); upstream
Twemoji code MIT; the font build code in soizo/twemoji-fonts is UNLICENSED.
See the repository's `NOTICE.md` and `dist/LICENSE-GRAPHICS` for the full
texts; the project owner's redistribution authorization with KatCPT is
recorded in `scripts/license-notices.mjs`.
