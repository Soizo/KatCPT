# Contributing

## Setup

```bash
npm install
npm run tauri dev
```

Requires a Rust toolchain; see the [Tauri prerequisites](https://tauri.app/start/prerequisites/).

## Project layout

```text
src/
  app/            our code
    App.tsx       app shell: chat and preferences views swap in place
    runtime.ts    chat adapter: AI SDK providers, attachments
    runtime.test.ts  adapter dispatch and configuration guards
    python-sandbox.ts  worker client: snapshots, timeouts, workspace sync
    python-worker.ts   Pyodide runtime and the Python import boundary
    python.ts     model-facing python and git tool definitions
    python-tool.tsx  renderers for the Python and git cards
    workspace.ts  session workspace reads/writes over the Tauri commands
    workspace.test.ts  MIME, base64 and workspace-path helpers
    workspace-blob.ts  blob URL hook for one workspace file
    workspace-image.tsx  markdown images that resolve /workspace/ paths
    rehype-image-paragraphs.ts  keep block images out of <p>
    rehype-image-paragraphs.test.ts  image paragraph regressions
    toolkit.ts    tool renderers mounted by the chat
    defaults.ts   software seeds: prefs, agents, Demo, offline catalog
    demo-provider.ts  dev-mode Demo provider and its canned replies
    user-data.ts  the user's store: profiles, agents, prefs, providers, sessions
    user-data.test.ts  store regression tests (vitest, mocked byte-mover)
    model-catalog.ts  models.dev fetch, dialect mapping, cache, model lists
    model-catalog.test.ts  catalog mapping and fallback regressions
    session-storage.ts  thread-list adapter backed by the session folders
    message-source.ts  whole-message edit buffer: markdown plus tagged parts
    message-source.test.ts  source round-trip and validation regressions
    commands.tsx  slash command adapter and popover for the composer
    compact.ts    /compact summary, checkpoint and history rewrite
    compact.test.ts  summary prompt and checkpoint regressions
    windows.ts    chat window and the pre-warmed Preferences webview
    window-sync.ts  cross-window change broadcasts
    window-effects.ts  document, catalog, link and shortcut effects shared by both entries
    window-ready.tsx   reveal a created window after React commits
    preferences-app.tsx  settings root for the separate preferences entry
    shortcuts.ts  rebindable app shortcuts: canonical combos and key events
    shortcuts.test.ts  binding parsing, display and modifier regressions
    shortcuts-section.tsx  Preferences → Shortcuts: key recorder rows
    i18n.ts       i18next setup and locale resources (English only today)
    error-boundary.tsx  crash fallbacks for render and bootstrap failures
    agent-selector.tsx   sidebar agent picker
    agent-section.tsx    Preferences → This Agent / All Agents: persona, catalog
    service-agents-section.tsx  Preferences → Service Agents: Namer model and switch
    session-title.ts     Namer titles: automatic and sidebar Auto Rename
    session-title.test.ts  Namer switch, fallback and on-demand rename
    connect-section.tsx  Preferences → Connect: GitHub CLI status and read-only token
    github.ts     model-facing gh tool (argv, read-only token)
    github-tool.tsx  GitHub tool card
    model-selector.tsx   composer picker, reads the store and the catalog
    models-section.tsx   Preferences → Models: providers, keys, model toggles
    provider-icon.tsx    SVG wrapper for a provider sprite symbol
    provider-icons.ts    sprite ids, brand aliases and the id resolver
    provider-icons.test.ts  icon id, alias and fallback regressions
    provider-icons/      vendored sprite from opencode plus its MIT note
    preferences-page.tsx    preferences view, opens as its own window
    preferences-sidebar.tsx  preferences nav: registry grouped-sidebar copy
    overrides.css project looks, layered over the registry css
  components/
    assistant-ui/ assistant-ui registry components
    ui/           shadcn base components
    icons/        registry icons
  hooks/          registry hooks
  lib/utils.ts    cn helper
  index.css       theme and styles
  main.tsx        chat entry: loads user data before the first render
  preferences.tsx settings entry: skips the chat bundle and session index
  preferences.html  settings window document
src-tauri/        desktop shell (Rust)
  src/lib.rs      thin byte-mover commands; atomic writes, keychain, single instance
  tauri.conf.json window, bundle, CSP and dev-server config
  capabilities/   plugin permissions
  scripts/        dev-only: one-time signing identity, cargo runner that uses it
scripts/          install-time helpers (the Pyodide wheel cache)
```

Branding: `src-tauri/icons/source.png` is the master app icon (1024px, with
alpha); `npx tauri icon src-tauri/icons/source.png` regenerates the committed
platform set beside it. `public/favicon.png` is the flat, background-filled
logo used as the page icon. The Rust binary is named `KatCPT` (`[[bin]]` plus
`mainBinaryName`) so the menu bar and Dock show the product name rather than
the lowercase crate name; the npm package stays `katcpt`.

## User data vs the app body

Everything the person owns is user data; the app body holds no user state of
its own and never touches localStorage. The store lives under the app data
directory: `user-data.yaml` (profiles, prefs, agent order, provider entries)
plus one folder per agent, `agents/<id>/`, holding its `agent.yaml` metadata,
its `system.txt` persona as plain text, and its sessions under
`sessions/<id>/` with a `session.json` sidecar and an append-only
`messages.jsonl` transcript — settled messages append, a crash-torn tail line
is skipped on read, and bloated logs compact on load. `agent.yaml` also carries
the per-agent `websearch`, `fetch` and `python` switches; all default to on,
including for newly added agents. Its `connectors` block holds the matching
per-agent switch for each connected CLI (today `github`), also defaulting on;
the profile-level connection still has to exist before the tool is offered.
Writes are atomic (temp file + rename) and keep a `user-data.yaml.bak` of the
previous document; one app instance runs at a time, though it may host two
webviews. The Rust commands only move bytes; `src/app/user-data.ts` parses,
validates, caches and writes, and
`src/app/session-storage.ts` maps assistant-ui's thread-list adapter onto the
folders. The sidebar orders sessions by last activity (`updatedAt`, falling
back to `createdAt`), and because assistant-ui keeps the order it loaded, the
chat reloads the thread-list metadata when a write moves a session to the top.
Session names come from the profile's Namer service (`prefs.services.namer`):
its chosen model writes a short title from the transcript after a run, and its
switch decides whether that happens automatically for every new session. The
sidebar's Auto Rename runs the same namer on demand, including on a session
that is not open, and still works while automatic naming is off. With no model
chosen, titles fall back to the first user message.
Software owns only the seeds in `defaults.ts` — once seeded, the
stored copy is the user's. Preferences → Data shows the path, reveals the
file, reloads after external edits, and exports a single-file backup.
Because the chat and Preferences webviews keep separate caches, each write
broadcasts `katcpt:user-data-changed`; the other window re-reads the document
without touching session message caches or in-flight flushes. Catalog
refreshes broadcast `katcpt:catalog-changed` so the model picker in the chat
window picks up new names and capabilities.

Each session may also carry a `workspace/` directory: the files its Python
runs and its git history. It is created on the first Python or git call, so
sessions that never use the sandbox stay as small as before. Deleting a
session removes the workspace with it, and the delete confirmation's size
counts the workspace recursively. The single-file export carries the
transcript, not the workspace bytes; the folder is the durable copy.

Provider keys live in the OS keychain; the YAML holds references only and the
key field is write-only. Reads go through a process-wide cache in the command
layer, so one grant per run covers every request; writes update the item in
place instead of recreating it, which keeps the access list the user already
approved. An ad-hoc dev build gets a new signature on every compile, and the
system treats that as a new application, so the dev setup pins one identity:
`src-tauri/scripts/dev-cert.sh` creates a self-signed "KatCPT Dev"
code-signing certificate once per machine, and the cargo runner
(`src-tauri/scripts/dev-sign.sh`, wired in `src-tauri/.cargo/config.toml`)
signs every dev build with it, which keeps the grant across rebuilds. Without
that identity the runner launches the ad-hoc binary and a rebuild asks again.
Release builds need a real signing identity for the same reason. The
models.dev catalog and its cache are app state, not user data, like the
pending-deletions bookkeeping. The Demo is a normal provider shown only while
Preferences → About → Dev mode is on. That switch and the setting itself exist
only in dev builds: a release bakes `DEV_BUILD` to false, hides the row and
forces the stored value back to false, so a profile carried over from a dev
build cannot surface the Demo. Its canned replies live in `demo-provider.ts`,
with no runtime branch. Decisions and sequencing live in
[ROADMAP.md](ROADMAP.md).

## Prompt caching

A cache hit needs a byte-stable prompt prefix, so the tool block is fixed per
agent and profile: `web_search`, `webfetch`, `python` and `git` appear only
when that agent enables them, the profile-level `github` connector appears only
while it is on and the agent's connectors block allows it, and every description
and schema stays untouched independent of any session state. The Python and git
tools capture the current agent and session in their `execute` closure, never in
the schema, so opening another conversation does not invalidate the prefix.
Models without tool calling get no tool block at all, and an agent with every
switch off and no connector sends none either; that too is fixed per model,
agent and profile. Anthropic caches nothing implicitly, so
that dialect gets two ephemeral
cache breakpoints, one on the system persona and one on the last message, at
the default five-minute TTL (no `ttl` field). Native OpenAI providers route the
cache by `promptCacheKey` set to the thread id, merged into the same options
bag as the effort choice. The history stays append-only: it is part of the
prefix being cached. A short persona anchor rides on every user turn as a
deterministic `<system-reminder>` suffix, so it stays near the newest message
while the prefix stays byte-stable. Page extraction runs in the app: `@mozilla/readability`
finds the article and `turndown` converts it to markdown, and both track their
latest releases through `^` ranges in `package.json`. When local extraction
fails, the page is retried through Jina Reader (`r.jina.ai`, anonymous 20
requests per minute), which sends the URL to a third-party service only on that
fallback path, and if the reader fails too the tool reports the page as
unreadable.

## Python workspace

The Python tool runs CPython 3.14 compiled to WebAssembly (Pyodide 314) in a
module worker, not on the host. The worker has no DOM and no host file system;
during user code the client removes the worker's `fetch`, `XMLHttpRequest`,
`WebSocket` and `EventSource` globals, and a Python `sys.meta_path` finder
refuses `js`, `pyodide_js`, `pyodide`, `micropip`, `pyodide_http`, `webbrowser`
and the package installers. `numpy`, `matplotlib` and `sympy` are installed;
`pandas` and `scipy` are not, so the tool description says so and the model
falls back to the standard library. Network globals return between runs so
Pyodide can load the wheels an import needs.

The npm package carries the core runtime; the optional wheels are fetched once
by `scripts/fetch-pyodide.mjs` into `node_modules/.cache/katcpt-pyodide`
(`postinstall`) from the version's own lock file. `vite.config.ts` serves that
directory at `/pyodide/` in dev and copies it into `dist/pyodide` for the
bundle, so the installed app never reaches the CDN. The CSP therefore allows
`'wasm-unsafe-eval'`: it permits WebAssembly compilation and does not re-enable
JavaScript `eval`.

A run copies the session's `workspace/` into the worker's in-memory
`/workspace`, executes, and sends back only added, modified and deleted files;
the main window writes them through Tauri. Python variables do not survive a
run, so multi-step work travels through files, which is also what makes the
git history useful. Limits: 8 MB per file, a 16 MB snapshot, a 30 second run,
and a 24 MB write-back; a file over the limit is reported to the model instead
of silently dropped. Missing files, `..`, absolute paths, `.git` and symlinks
are rejected in Rust before a write or read leaves the session folder.

matplotlib uses the Agg backend, so figures are saved as PNGs under
`workspace/.katcpt/plots/` after the run even if the code never calls
`savefig`. The card previews image files and renders every produced file with
the assistant-ui File element; the transcript stores paths and sizes, and the
card reads bytes on demand through `workspace_read`. The File row's folder
action reveals the file in Finder (`reveal_workspace_file`); File's own
download link stays for attachments that do not live in a workspace. matplotlib ships DejaVu
only, so Chinese labels currently render as boxes; the tool description asks
for English labels until a small CJK font is bundled.

The assistant can put a generated image in its reply with
`![description](/workspace/path.png)`. `MarkdownText`'s image renderer maps
that prefix (and a bare `workspace/`) to the open session's workspace, reads
the file through `workspace_read`, and swaps in a blob URL; a missing file
shows its alt text instead of a broken-image icon. The tool description tells
the model to save an image first and reference it this way. Every markdown
image renders through the assistant-ui Image element (preview plus fullscreen
zoom, no caption or filename below it); `rehypeImageParagraphs` turns a
paragraph that holds one into a styled div, because the element is a block.

The git tool is not a shell: the model picks `status`, `diff`, `log`, `commit`
or `restore`, and Rust maps that to libgit2 calls whose paths are validated
first. The repository lives in the workspace, is configured with a local
`KatCPT <katcpt@localhost>` identity and a `.gitignore` for `__pycache__`,
`*.pyc`, `.katcpt/` and `.mplconfig/`, and has no remotes. Auto-commits are
deliberate: the model commits when it has something worth keeping, and the
description tells it to commit before restoring changes it needs. The
per-agent Python switch turns the tool, the git tool and the workspace off
together; it defaults on for new and existing agents.

## Connect

Connectors stay CLI-first: the app runs the tool the person already has instead
of reimplementing a provider API. GitHub is the first one and runs `gh`. The
Connect page links to a fine-grained token form; the token is stored in the OS
keychain under a profile-scoped reference and the YAML keeps only
`prefs.connect.github.enabled`. The Rust runner starts `gh` with that token in
its environment, a private `GH_CONFIG_DIR` so user aliases and extensions never
enter a model call, a neutral working directory, no interactive pager or editor,
a 60 second ceiling and a 32 KB output cap.

The read-only boundary is the token's GitHub permissions, not an argv allowlist
in the app: a fine-grained token with read metadata, contents, issues and pull
requests lets `gh` read and makes GitHub itself reject writes. Chat therefore
reads repositories, issues and pull requests but cannot create or change them.
The model-facing `github` tool takes gh's arguments as an array, so no shell
parses them; `toolkit.ts` mounts the card, and the runtime offers the tool only
while the connector is on and the active agent's Connect switch allows it. The
Connect switch sits in This Agent beside Tools and defaults on.

## Message source editing

Editing any message opens its whole source as plain text. Markdown text stays
raw; thinking and tool calls are `<katcpt:reasoning>` and
`<katcpt:tool-call>` blocks with nested `<katcpt:args>` and
`<katcpt:result>`. JSON blocks are pretty-printed and must parse back; a
structural tag is only recognized at the start of a line outside a fenced code
block, and a literal one is escaped with a leading backslash. Parts that have
no text form keep their place as `<katcpt:preserved index="…" />`.
`src/app/message-source.ts` owns the serialization, parsing and validation;
the edit composer keeps the upstream textarea but bypasses its send path,
because that path can only carry a single text part.

## Slash commands

The commands menu uses the assistant-ui
[composer slash commands element](https://www.assistant-ui.com/elements/composer-slash-commands):
`src/app/commands.tsx` keeps the command list and the composer draft, filters
it with `useSlashMatches`, and renders the element's `ComposerMenu` and
`ComposerCommandItem` directly. The row is icon, `/name` and the ⇥ hint on the
highlighted item; commands carry no description. A `/` token is detected at
the caret anywhere at a word boundary. Click, Tab and Enter all attach the
chosen command as a composer chip and remove its `/token`; the remaining
draft is that command's arguments. Send or Enter with a chip runs the command
with the draft as args instead of sending a normal user message; Escape
dismisses the menu and leaves the slash text alone. Adding a command is one
entry in that file. The first command is `/compact`: it asks the session's
current model for a structured continuation checkpoint of the conversation
before the command, then appends one checkpoint user message at that position.
The summarizer follows OpenCode's shape: the transcript is wrapped in
`<conversation>` tags, the instruction and template come after it, and the
reply must use the sections Objective, Requirements, Decisions, Work State,
Next Move, Relevant Files and Important Context. A reply that skips the
template gets one nudge and then fails, so a chat reply is never stored as a
summary. With an existing checkpoint, only the messages after it are new and
the prompt asks for an updated checkpoint instead of re-summarizing the raw
history; running compact with nothing new and no arguments is a no-op, unless
the newest checkpoint is not a template summary, in which case the command
rebuilds it from the visible transcript. The
checkpoint keeps the summary as data (`metadata.custom.compacted` and
`metadata.custom.summary`) and its content is the summary alone.
`toModelMessages` in `runtime.ts` wraps it in the OpenCode-style
`<conversation-checkpoint><summary>…</summary></conversation-checkpoint>`
frame only when the history is sent to a model, and legacy
`Earlier conversation summary (compacted):` labels are stripped on read and at
the model boundary. The full transcript stays visible; the runtime's model
history starts at the newest checkpoint, so older turns exist in the UI but
only the summary (plus later turns) goes to the model. It refuses while a run
is active and aborts if the thread changed while the summary was being
generated. While it runs, the composer shows the official `ThinkingIndicator`
with the label "Compacting conversation…" and a live elapsed badge, and the
send control becomes a Stop button. Stopping aborts the summary and keeps the
command chip and draft for a retry; a running model turn uses the same stop
control.

## Model capabilities

The catalog's `toolCall`, `attachment` and input modalities decide what a run
sends and what the composer offers: tools only where the model calls them,
effort only at the levels it lists, and attachments only for the kinds of file
it reads. `modelCapabilities` in `model-catalog.ts` answers for one model,
while `model-capabilities.ts` holds the picker's current selection so the
attachment adapter and `ComposerAddAttachment` can read it outside React.
Unknown providers and models (custom endpoints, Demo, and caches written
before modalities were mapped) stay permissive, matching the behaviour from
before the catalog existed. assistant-ui checks every file against the
adapter's `accept` string before the adapter sees it, so the adapter only
delegates to the official image and text adapters.

## Attachments

Dropped and picked files reach the composer through assistant-ui's dropzone
and file input; `tauri.conf.json` keeps `dragDropEnabled` off so Tauri's
native handler does not consume OS file drops before HTML5 sees them. The
adapter in `attachments.ts` hands image and text files to the official
adapters, guessing an image's MIME type from its name when the OS leaves the
File without one, and the accept list carries image extensions alongside the
MIME types for the same reason. A transcript never stores the File handle:
JSON turns it into `{}`, which reads back as a truthy non-Blob and makes the
preview call `createObjectURL` on it, so `user-data.ts` strips the handle on
write and on read while the attachment's content keeps the data URL.

## Fonts

`applyFonts` writes the five slots onto the root as `--font-*`. Keep the
font tokens in a non-inline `@theme` block: `@theme inline` bakes the seeded
Geist stack into every `font-sans` utility, so the user's Sans slot never
reaches chrome or prose. Code blocks follow the Mono slot through the
`.aui-md pre` / `.aui-shiki-base pre` override; inline code already uses
`font-mono`. The emoji split rules are under registry maintenance below.

## Math rendering

The Markdown renderer is `rehype-katex`; its KaTeX must be the same version as
the `katex` stylesheet imported by `markdown-text.tsx`. `package.json` overrides
`katex` to the direct dependency, so `rehype-katex`, `remark-math` and the CSS
all resolve to one copy. A nested KaTeX would emit the old `sizing` classes
while the newer CSS expects `katex-sizing`, leaving scripts and fraction
numerators at full size.

KaTeX's CJK fallback has no glyph metrics: it measures each CJK glyph as a
Latin "M", so Chinese can look large relative to the small Latin in scripts.
`overrides.css` keeps `.katex .cjk_fallback` on `--font-serif` at the normal
math size, then sets `0.9em` only inside KaTeX's `size3`/`size4` script
wrappers. `mtight` is spacing, not a size, so it is not targeted. On `.katex`
itself only `font-family` is overridden: the `font` shorthand would reset
KaTeX's `line-height: 1.2` to `normal` and misalign inline fractions. Nothing
else changes: the KaTeX `Size1`–`Size4` families and the page fonts stay as
they are.

## Windows

`main` is the chat. Preferences is a separate document
(`preferences.html`) with its own entry, so the settings webview never parses
the chat runtime, transcript elements or highlighter bundles. Its webview is
warmed in the background once the chat window is idle and focused if it is
already open, so settings never replaces the conversation. Its detail header
carries the page path next to the sidebar toggle, while the sidebar header
stays the app title. Both labels share one capability in
`src-tauri/capabilities/default.json`; a new runtime window label has to be
added there. Window creation lives in `src/app/windows.ts`; the cross-window
store broadcasts live in `src/app/window-sync.ts`.

The settings webview is warmed at idle once the chat window loads, then kept
loaded: closing it hides it, so reopening only shows an already-rendered
window. Both windows start hidden so their blank first web frame never shows,
and the native background follows the light/dark slot. `main` is revealed from
Rust's setup only if the frontend has not revealed it after three seconds;
`preferences` has the same fallback in `windows.ts`. Keep the reveal after
React commits, update the native background when the theme changes, and drop
the hidden settings window when the chat window closes so the app can exit.

Preferences skips the session index (`initUserData({ sessions: false })`)
because it never lists sessions; removing an agent asks for it on demand.

Shortcuts are preferences, not a native menu: the profile's YAML stores each
binding as a canonical `meta+shift+k` string, and both entries match it in the
same keydown listener (`window-effects.ts`), so a rebind takes effect in every
window. A binding must include meta, ctrl or alt; without one, ordinary typing
would fire it. `Preferences → Shortcuts` records the next key press, Escape
cancels, and a hand-edited or unusable combo falls back to the seed.

## Design

The visual system is documented in [DESIGN.md](DESIGN.md). Never restyle
registry files by hand: use props, wrappers in `src/app/`, or
`src/app/overrides.css`.

## Do not hand-edit registry files

Everything under `src/components/`, `src/hooks/`, `src/lib/utils.ts` and
`src/index.css` is generated by the registry (`components.json` configures
the paths; `npx shadcn@latest add "@assistant-ui/thread"` writes to them).
Editing by hand means the next install overwrites your work.

Exception: assistant-ui ships no localization hook, so the copy-bearing
elements we render are project-maintained i18n copies: `markdown-text.tsx`,
`mermaid-diagram.tsx`, `thread.aui.tsx`, `thread-list.aui.tsx`,
`threadlist-sidebar.aui.tsx`, `image.tsx`, `model-selector.tsx`,
`web-search.tsx`, `file.tsx` and `attachment.aui.tsx`. Their diffs are copy-only
(plus `useTranslation` hooks and the emoji slot, below) and seven documented
extension points: `ComposerAddAttachment` accepts children rendered inside its menu
after the stock item, `ThreadComponents.ComposerMenuExtra` feeds them from the
app, `WebSearch` accepts an optional `error` string shown in place of its
status line, `WebSearch` accepts `collapsible`/`defaultOpen` to fold its source
rows under a summary trigger, reusing the registry Collapsible,
`WebSearch` results carry an optional `url` and render as anchors opened by
the app's external-link interceptor, `ComposerAddAttachment` disables its
trigger and its stock add-files item when the current model accepts no files,
reading that from `src/app/model-capabilities.ts`, and `MarkdownText`'s image
renderer resolves `/workspace/<path>` sources through the open session's
workspace. `file.tsx` also adds `File.Reveal`, the folder-button action that
selects a workspace file in Finder; the rest of that file stays copy-only.
Maintained corrections
ride along: `WebSearch` reserves its result height only while
searching and results are still landing (`searching && results.length > 0`);
keys result rows by index because real providers repeat domains; shows
each source's real favicon from Yandex with an initial fallback;
`ModelSelectorEffort` clears the picked level when it is clicked again so the
run falls back to the model's default; `UserActionBar` offers Copy next to
Edit so a sent message can be copied without reopening the composer;
`AssistantActionBar` offers Edit too, so a reply can be corrected in place
while keeping its reasoning and tool parts; `EditComposer` edits the whole
message source instead of just its text. The composer textarea carries
markdown plus `<katcpt:…>` blocks for thinking and tool calls, and Save or
Update parse it back before appending. Save forks and re-appends the old reply
and everything after it with `startRun: false`; Update, which only user
messages get, starts a run. An assistant edit has no reply to regenerate, so
its composer offers Cancel and Save only; the chat composer renders the
slash menu, the command chip, the send interception and the compacting
indicator; and `ThreadMessage` renders a message whose `custom.compacted` is
set as the checkpoint card.
Re-apply them after a registry upgrade. A newly adopted element with visible
copy joins this list; everything else stays byte-identical.

`composer.tsx` is the official composer element. Only its `ComposerMenu`,
`ComposerCommandItem` and `useSlashMatches` exports are used. One extension:
`ComposerCommandItem` accepts a `hint` prop so the app can show `⇥` instead of
the stock return glyph. `thinking-indicator.tsx` is used as shipped; the
label and elapsed time come from `commands.tsx`.

`markdown-text.tsx` also mounts the app's `rehypeEmoji` plugin
(`src/app/emoji-rehype.ts`). It wraps each emoji in `.aui-emoji` so the
user's emoji font only ever applies to the glyph: a COLR emoji font inside a
text run makes WebKit paint the text after it with the emoji palette
(webkit.org/b/281739), which also leaves that text on its old color when the
theme changes. Keep the emoji font out of the `html` and `.aui-md` stacks.
Plain-text render points (user messages, session titles, spoken text, agent
names, search rows, tool-approval text and the conversation-map card) use
`EmojiText` (`src/app/emoji-text.tsx`), which splits the same way, so the
font slot reaches those too. `conversation-map.tsx` is registry-owned and the
card's markup lives inside it, so its title and preview are the one emoji
correction to re-apply after a registry install.

Editable fields are the exception: a `textarea` or `input` cannot hold a span
per glyph, so their stack names `--font-emoji` directly. That leaves the
stale-paint half of the bug, so `public/theme-init.js` re-shapes each field
once after a theme change (the emoji font drops for one frame) and WebKit
records the glyphs again with the new color. Both halves are needed; keep
them in sync.

`src/index.css` carries two maintained edits of its own. The font tokens sit
in a non-inline `@theme` block so `font-sans` resolves through the runtime
slot; `@theme inline` would freeze the seeded Geist stack into the utility.
The palette is plain sRGB instead of the registry's `oklch()`. When a COLR
emoji glyph is painted,
WebKit draws the text after it with a colour derived from the emoji palette
(webkit.org/b/281739): `oklch()` tokens come out as a dark olive or blue
instead of the theme colour, while sRGB values survive. Reverting the
conversion was tried and brought the bleeding back, so keep it — the emoji
plugin above only prevents the stale repaint. Re-apply after a registry
install.

## Releasing

Two manual workflows in `.github/workflows` own the version and the release.
**Bump Version** takes a version such as `0.6.0`, writes it to `package.json`,
`package-lock.json`, `src-tauri/Cargo.toml` and `Cargo.lock`, runs the checks,
then commits `Release <version>` and pushes. **Release** reads the version from
`package.json` (or the dispatched input), refuses an existing tag, builds the
macOS bundle with `npm run tauri build`, creates the annotated `v<version>`
tag, and publishes a pre-release with the dmg attached. The tag belongs to the
release run, not the bump, so a version can be bumped and reviewed before it
ships. Both use the default `GITHUB_TOKEN` with `contents: write`; no extra
secrets. Pushes made with that token do not start CI, which is why the bump
workflow runs the checks itself.

The About page reads the installed version through `getVersion`, so the value
there always matches the bundle rather than a hand-written constant.

## Code style

Project files only — registry files are excluded in `.prettierignore`.
Double quotes, semicolons, two-space indent, trailing commas, 80 columns.
Component files start capitalized (`App.tsx`), other files lowercase.
Everything in code is English; comments explain why, in one line. All
visible words go through `src/app/i18n.ts`; fixed product names, keys and
paths stay literal; locale names stay in their own language.

Before committing: `npm run format`, `npm run build`, `npm test`, and
`cargo check` in `src-tauri` for Rust changes. CI runs the same checks.

## License

By contributing, you agree that your contributions are licensed under the
[Apache-2.0](LICENSE) license that covers this project.
