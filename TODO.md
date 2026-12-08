# TODO

Working list for the attachment, message-editing and media-tool work. Check items
off as they land; keep the contract in [AGENTS.md](AGENTS.md) and the visual
rules in [DESIGN.md](DESIGN.md).

## P0 Text attachments

- [x] `model-capabilities.ts`: add `TEXT_EXTENSIONS` (`.md`, `.py`, `.ts`,
      `.tsx`, `.yaml`, `.toml`, `.sh`, `.go`, `.rs`, ...).
- [x] Add broad text MIME: `text/*`, `application/json`, `application/xml`,
      `application/yaml`, `application/toml`, `application/javascript`,
      `application/x-sh`.
- [x] Text attachments are available to every chat model; `attachment` gates
      images only.
- [x] `.svg` joins the image extensions; image models treat it as an image,
      text-only models treat it as text.
- [x] Extend `model-capabilities.test.ts` (`.py`, empty-MIME `.ts`, `.yaml`,
      empty-MIME `.md`, `.svg`, text-only, no-files).

## P0.5 Escape user text at the model boundary

- [x] `src/app/user-text.ts`: escape `&`, `<`, `>` and drop invalid XML
      controls.
- [x] Apply to user text in `toModelMessages`; leave attachment content alone.
- [x] Escape checkpoint summaries, the compaction transcript, extra
      instructions and the title transcript.
- [x] Keep stored text, the UI and Copy unescaped.
- [x] Tests for user text, model history and checkpoint frames.

## P1 SVG in model requests

- [x] `src/app/svg-image.ts`: `<img>` + canvas rasterizer, size cap, taint
      handling, cache.
- [x] `runtime.ts`: convert SVG image parts to PNG after `toModelMessages`.
- [x] Fall back to the SVG source text when rendering fails.
- [x] Text-only models receive SVG as text, never as an image part.
- [x] Tests for detection, mapping and fallback.

## P2 Normal user-message editing

- [x] `src/app/command-chip.tsx`: shared sent/edit command chip.
- [x] `attachment.aui.tsx`: export `AttachmentUI`; add a
      `ComposerAttachments` `renderAttachment` extension.
- [x] `src/app/edit-user-message.tsx`: composer shell plus dropzone; plain-text
      textarea.
- [x] Attachments/images render as tiles with the existing X and a replace
      action.
- [x] One local command slot: chip, X remove, menu replace; disable adding a
      second command.
- [x] Reuse `ComposerAddAttachment`; keep "Add photos & files", add a Command
      submenu.
- [x] `src/app/user-edit.ts`: build content, filter the command attachment,
      prepare pending attachments, preserve metadata.
- [x] Save forks and copies the tail; Update runs; command Update resends.
- [x] Tests for text + attachments, command only, command + text, removing a
      command, replace/remove attachment.

## P3 Raw XML

- [x] Serialize `message.attachments` as
      `<katcpt:attachment id name type contentType />` references.
- [x] Parse references against the original attachments: unknown/duplicate ids
      error, unreferenced attachments drop, order follows raw.
- [x] `MessageSourceResult` carries `attachments`; the raw editor saves them.
- [x] Add `unknown-attachment` and `duplicate-attachment` errors and copy.
- [x] User message More menu: "Edit as raw XML".
- [x] `ThreadRoot` raw-edit context; `ThreadMessage` picks the normal or raw
      editor and clears the flag on exit.
- [x] Assistant and checkpoint messages keep the raw editor.
- [x] Tests: round-trip, unknown id, duplicate id, dropped reference, copied
      reference rejected.
- [x] Document that raw attachments are references and do not travel with a
      copied source.

## P4 Media tool

- [x] `src/app/media-render.ts`: `extractVideoFrame(blob, time)` and
      `renderSvgToPng(svg)`; video size/duration, output size and timeout caps.
- [x] `src/app/media-tool.tsx`: `media` tool with `video_frame` and `svg_png`;
      source accepts `attachment:<id>` or a workspace path.
- [x] Write PNGs to `.katcpt/media/`; return path, width, height, bytes and
      time.
- [x] Tool card previews the PNG, shows dimensions/time and reveals the file.
- [x] Register `media` in `tool-registry.ts`, `runtime.ts` and `toolkit.ts`.
- [x] Video reads workspace paths first; a video attachment adapter comes later
      and writes to the workspace, not the transcript.
- [x] First version returns the workspace path and card preview; image tool
      result content stays an optional, provider-dependent follow-up.
- [ ] Tests for paths, time, size caps, MIME, output names; canvas/video checked
      by hand. (helpers covered; manual check in P5)

## P5 Finish

- [x] Add all new strings to `src/app/i18n.ts`.
- [x] Update `docs/runtime.md`, `docs/tools.md`, `docs/ui.md`,
      `docs/architecture.md`.
- [x] Update `DESIGN.md` product rules: text attachments on every model; normal
      user edit is plain text plus chips; raw XML lives in More.
- [x] Run `npm test`, `npm run build`, `npm run lint`, `npm run format:check`.
- [ ] Check text file types, SVG rendering, normal edit, raw references and the
      media tool by hand. (needs the running app)
- [x] Commit in Conventional Commit batches; keep commits local.

## Composer follow-ups

- [ ] The edit composer's replace input snapshots `attachmentAccept()` at render;
      subscribe to model capabilities so a model switch mid-edit updates it.
- [ ] Command-attachment cleanup runs once per edit. Recheck if edit attachments
      ever become asynchronous; the library currently lifts them synchronously.
- [ ] The command chip opens a replace menu but has no chevron affordance.
