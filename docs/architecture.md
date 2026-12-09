# Architecture

Read when touching storage, sessions, windows, keychain or the Rust shell.

## File map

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
    workspace-fs.ts  file-tool backend over the workspace commands
    files.ts      model-facing file delete tool
    files-tool.tsx  file tool cards: read, write, edit, delete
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
    message-source.ts  whole-message source codec: markdown, tagged parts, attachment refs
    message-source.test.ts  source round-trip and validation regressions
    json-markup.ts  universal JSON ⇄ XML codec for part fields
    json-markup.test.ts  codec type, key and whitespace regressions
    commands.tsx  slash command adapter and popover for the composer
    command-message.ts  command data part and model-history filters
    command-message.test.ts  command marker and filter regressions
    command-chip.tsx  shared sent/edit command chip
    edit-user-message.tsx  normal user editor: text, attachment tiles, one command
    user-edit.ts  rebuild an edited user turn from text, attachments and command
    user-edit.test.ts  edit payload and command-slot regressions
    svg-image.ts  SVG request rasterizer and text fallback
    svg-image.test.ts  SVG data URL and model-message mapping regressions
    media-render.ts  webview video frame and SVG render helpers
    media-render.test.ts  media payload and data URL regressions
    media-tool.tsx  media tool definition and card (video frames, SVG PNGs)
    workspace-file-row.tsx  shared workspace File row for tool cards
    thread-wait.ts  wait for an append and copy a branch tail
    compact.ts    /compact summary, chunking, checkpoint and history rewrite
    compact.test.ts  summary prompt, chunking and checkpoint regressions
    recall.ts     model-facing conversation search and full-text read
    recall-tool.tsx  recall card
    recall.test.ts  search, read and pagination regressions
    run-usage.ts  newest provider-reported input tokens per session
    run-trace.ts  dev-only run diagnostics beside the sessions
    run-trace.test.ts  abort-kind regressions
    token-budget.ts  auto-compact budget and CJK-aware estimates
    token-budget.test.ts  budget and estimate regressions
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
    agent-section.tsx    Preferences → Agent Edit / Agents: persona, catalog
    service-agents-section.tsx  Preferences → Service Agents: Namer model and switch
    session-title.ts     Namer titles: automatic and sidebar Auto Rename
    session-title.test.ts  Namer switch, fallback and on-demand rename
    connect-section.tsx  Preferences → Connect: GitHub CLI status and read-only token
    github.ts     model-facing gh tool (argv, read-only token)
    github-tool.tsx  GitHub tool card
    model-selector.tsx   composer picker, reads the store and the catalog
    composer-tools-menu.tsx  session tool switches in Upload & Tools
    chat-agent-context.ts  the chat window's agent for app-layer menus
    session-tools.ts  session override cache bridging the async write
    tool-registry.ts  tool catalogue, defaults and effective switch merge
    models-section.tsx   Preferences → Models / Model Edit: providers, keys, models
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

## User data vs the app body

Everything the person owns is user data; the app body holds no user state of
its own and never touches localStorage. The store lives under the app data
directory: `user-data.yaml` (profiles, prefs, agent order, provider entries)
plus one folder per agent, `agents/<id>/`, holding its `agent.yaml` metadata,
its `system.txt` persona, its `reminders.txt` standing reminder, its optional
`variables.ts` script, and its sessions under `sessions/<id>/` with a
`session.json` sidecar and an append-only `messages.jsonl` transcript — settled
messages append, a deleted message adds a `delete` line and its children relink
to the nearest surviving parent, a crash-torn tail line is skipped on read, and
bloated logs compact on load.

`agent.yaml` also carries the per-agent tool switches (default on, including
for new agents). Its `connectors` block holds the matching per-agent switch for
each connected CLI (today `github`), also defaulting on; the profile-level
connection still has to exist before the tool is offered. The optional `template` block holds the regex pattern and flags used
by the persona's placeholders. `reminders.txt` holds the standing reminder
repeated on user turns, and `variables.ts` holds an optional TypeScript script
that supplies extra placeholder values.

Writes are atomic (temp file + rename) and keep a `user-data.yaml.bak` of the
previous document; one app instance runs at a time, though it may host two
webviews. The Rust commands only move bytes; `src/app/user-data.ts` parses,
validates, caches and writes, and `src/app/session-storage.ts` maps
assistant-ui's thread-list adapter onto the folders.

The sidebar orders sessions by last activity (`updatedAt`, falling back to
`createdAt`). Because assistant-ui keeps the order it loaded, the chat reloads
the thread-list metadata when a write moves a session to the top. Session names
come from the profile's Namer service (`prefs.services.namer`): its chosen
model writes a short title from the transcript after a run, and its switch
decides whether that happens automatically for every new session. The sidebar's
Auto Rename runs the same namer on demand, including on a session that is not
open, and still works while automatic naming is off. With no model chosen,
titles fall back to the first user message.

Software owns only the seeds in `defaults.ts` — once seeded, the stored copy is
the user's. Preferences → Data shows the path, reveals the file, reloads after
external edits, and exports a single-file backup. Because the chat and
Preferences webviews keep separate caches, each write broadcasts
`katcpt:user-data-changed`; the other window re-reads the document without
touching session message caches or in-flight flushes. Catalog refreshes
broadcast `katcpt:catalog-changed` so the model picker in the chat window picks
up new names and capabilities.

Each session may also carry a `workspace/` directory: the files its Python runs
and its git history, plus the text files its file tools read and edit. It is
created on the first Python, git or file-tool call, so sessions that never use
the sandbox stay as small as before. Deleting a session removes
the workspace with it, and the delete confirmation's size counts the workspace
recursively. The single-file export carries the transcript, not the workspace
bytes; the folder is the durable copy.

## Keychain and signing

Provider keys live in the OS keychain; the YAML holds references only and the
key field shows a masked prefix and last two characters, never the full key.
Reads go through a process-wide cache in the command layer, so one grant per
run covers every request; writes update the item in place instead of recreating
it, which keeps the access list the user already approved.

An ad-hoc dev build gets a new signature on every compile, and the system treats
that as a new application, so the dev setup pins one identity:
`src-tauri/scripts/dev-cert.sh` creates a self-signed "KatCPT Dev" code-signing
certificate once per machine, and the cargo runner
(`src-tauri/scripts/dev-sign.sh`, wired in `src-tauri/.cargo/config.toml`) signs
every dev build with it, which keeps the grant across rebuilds. Without that
identity the runner launches the ad-hoc binary and a rebuild asks again.
Release builds need a real signing identity for the same reason.

## App state and Demo

The models.dev catalog and its cache are app state, not user data, like the
pending-deletions bookkeeping. The Demo is a normal provider shown only while
Preferences → About → Dev mode is on. That switch and the setting itself exist
only in dev builds: a release bakes `DEV_BUILD` to false, hides the row and
forces the stored value back to false, so a profile carried over from a dev
build cannot surface the Demo. Its canned replies live in `demo-provider.ts`,
with no runtime branch.

## Windows

`main` is the launch chat window. Every extra conversation is another webview
of the same document with a unique `chat-<uuid>` label; a capability glob
covers both labels in `src-tauri/capabilities/default.json`. Each chat window
owns its runtime, agent and current session. A created window carries its start
in the URL: `?agent=<id>` for the agent, `?new=1` for a fresh session and
`?session=<id>` to duplicate an existing one. Only `main` writes
`activeAgentId` and `activeSessionId`, so the next launch restores the launch
window's pair and extra windows stay ephemeral.

A Rust `ChatAgents` registry maps each window label to its agent and remembers
the last focused window. The sidebar picker asks whether another window already
owns the selected agent: if so it focuses that window and leaves this one alone;
if not, this window switches. Preferences → Agent Edit edits the last focused
window's agent and its current selector follows the same rule, moving that
window when no window owns the agent. Extra windows never change the launch
window's stored agent.

Preferences remains a separate document (`preferences.html`) with its own
entry, so the settings webview never parses the chat runtime, transcript
elements or highlighter bundles. Its webview is warmed in the background once
the launch chat window is idle and kept loaded: closing it hides it. Settings
stays alive while any chat window exists; closing the last chat window destroys
Preferences whether it is hidden or visible. When a chat window closes, the
Rust registry moves the "last focused" slot to the most recently focused
remaining window, so Agent Edit never points at a closed window. A second
launch focuses any chat window, not only `main`. Window creation lives in
`src/app/windows.ts`; the cross-window broadcasts live in
`src/app/window-sync.ts`.

Duplicating a window opens the same session as a second view. A Rust
per-session run lock lets only one window send at a time; the second send shows
a visible error. Message flushes broadcast the session id and the idle copy
reloads the main thread, so the two views stay together. Session sidecars
broadcast structural changes (new session, rename, archive, model) and other
windows rescan the session index. The thread-list adapter only deletes
sessions it has already seen, so a stale window cannot wipe a conversation
another window just created.

Chat windows start hidden so their blank first web frame never shows, and the
native background follows the light/dark slot. `main` is revealed from Rust's
setup only if the frontend has not revealed it after three seconds; created
chat and `preferences` windows have the same fallback in `windows.ts`. Keep the
reveal after React commits and update the native background when the theme
changes. Preferences skips the session index (`initUserData({ sessions:
false })`) because it never lists sessions; removing an agent asks for it on
demand.

Native full screen is refused for every webview: `on_page_load` calls
`refuse_fullscreen` in `lib.rs`, which clears
`NSWindowCollectionBehaviorFullScreenPrimary` and sets `FullScreenNone`. The
green light keeps its zoom role and no window can take over a Space. New
windows inherit this because every page load goes through the same hook.

Shortcuts are preferences, not a native menu: the profile's YAML stores each
action as a list of canonical `meta+shift+k` strings, and both entries match
them in the same keydown listener (`window-effects.ts`), so a rebind takes
effect in every window. A scalar string from an older file is accepted as a
one-binding list. A binding must include meta, ctrl or alt; without one,
ordinary typing would fire it. Preferences → Shortcuts records the next key
press, Escape cancels, Delete removes a binding and the plus button appends
one. Duplicate combos are kept so the row can name both owners; dispatch takes
the first action in display order. An unusable combo falls back to the seed.

New Session switches the current chat window in place, New Window opens a fresh
chat window, and Duplicate Window opens the current session as a second view.
The seeds are ⌘⇧O, ⌘N and ⌘⇧N; Preferences stays on ⌘,.

## Branding

`src-tauri/icons/source.png` is the master app icon (1024px, with alpha);
`npx tauri icon src-tauri/icons/source.png` regenerates the committed platform
set beside it. `public/favicon.png` is the flat, background-filled logo used as
the page icon. The Rust binary is named `KatCPT` (`[[bin]]` plus
`mainBinaryName`) so the menu bar and Dock show the product name rather than
the lowercase crate name; the npm package stays `katcpt`.
