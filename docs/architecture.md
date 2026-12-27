# Architecture

Read when touching storage, sessions, windows, keychain or the Rust shell.

## Storage format

Everything the person owns is user data; the app body holds no user state of
its own and never touches localStorage. Every read and write goes through
`src/app/user-data.ts`, a facade over `user-data-schema.ts`,
`user-data-state.ts`, `agent-docs.ts`, `session-index.ts`, `session-log.ts`
(transcript replay, diff and flush), `user-data-migrations.ts` and
`provider-keys.ts`; the whole public surface stays importable from
`user-data.ts`. The Rust commands only move bytes; the facade parses,
validates, caches and writes, and `session-storage.ts` maps assistant-ui's
thread-list adapter onto the folders.

The store lives under the app data directory: `user-data.yaml` (profiles,
prefs, agent order, provider entries) plus one folder per agent,
`agents/<id>/`, holding its `agent.yaml` metadata, its `system.txt` persona,
its optional `system-extra.txt` persona addition, its `reminders.txt` standing
reminder, its optional `variables.ts` script,
and its sessions under `sessions/<id>/` with a `session.json` sidecar (which
keeps the title, the last model and the per-session `noMemory` flag) and an
append-only `messages.jsonl` transcript — settled messages append, a deleted
message adds a `delete` line and its children relink to the nearest surviving
parent, a crash-torn tail line is skipped on read, and bloated logs compact
on load.

`agent.yaml` also carries the per-agent tool switches (default on, including
for new agents). Its `connectors` block holds the matching per-agent switch
for each connected CLI (today `github`), also defaulting on; the
profile-level connection still has to exist before the tool is offered. The
optional `template` block holds the regex pattern and flags used by the
persona's placeholders. `defaultModel` is what new sessions start on; unset
means "last used", falling back to `lastModel` (the model the agent last ran,
written by the run). `reminders.txt` holds the standing reminder repeated
on user turns, and `variables.ts` holds an optional TypeScript script that
supplies extra placeholder values.

Writes are atomic (temp file + rename) and keep a `user-data.yaml.bak` of the
previous document; one app instance runs at a time, though it may host many
webviews.

The data directory follows the bundle identifier: `com.katcpt.desktop` for
release, `com.katcpt.desktop.dev` for dev (`src-tauri/tauri.dev.conf.json`,
merged by `npm run tauri dev`), so dev and release never share a store or a
single-instance lock. The old identifier's `.app` suffix made Finder treat
the data folder as an app bundle; the first release run moves an existing
`com.katcpt.app` folder to the new path before anything reads the store, and
dev starts fresh.

Each session may also carry a `workspace/` directory: the files its Python
runs and its git history, plus the text files its file tools read and edit.
It is created on the first Python, git or file-tool call, so sessions that
never use the sandbox stay small. Session delete is immediate, with no
confirmation dialog, and removes the workspace with it; only agent delete
asks for confirmation. The single-file export carries the transcript, not
the workspace bytes; the folder is the durable copy. Duplicating a session or
forking from a message copies only the transcript; the new session references
the original session's workspace files (the workspace is not copied).

The sidebar orders sessions by last activity (`updatedAt`, falling back to
`createdAt`). Because assistant-ui keeps the metadata it loaded, the chat
reloads the thread-list metadata when a write moves a session to the top or
changes its title, so a rename / auto-name in another window propagates.
Titles come from the profile's Namer service (`prefs.services.namer`); the
naming rules live in [runtime.md](runtime.md).

Software owns only the seeds in `defaults.ts` — once seeded, the stored copy
is the user's. Preferences → Data shows the path, reveals the file, reloads
after external edits, and exports a single-file backup. Because the chat and
Preferences webviews keep separate caches, each write broadcasts
`katcpt:user-data-changed`; the other window re-reads the document without
touching session message caches or in-flight flushes. Catalog refreshes
broadcast `katcpt:catalog-changed` so the model picker in the chat window
picks up new names and capabilities.

## Keychain and signing

Provider keys live in `secrets.enc` in the data directory: an AES-256-GCM
encrypted JSON map of reference → secret, written atomically (temp file +
rename) with a fresh random nonce per write. One random 32-byte master key
in the OS keychain unlocks it — service `katcpt`, account `master-key`, or
`katcpt-dev` in dev — and both the key and the decrypted map stay cached in
process memory, so one keychain grant per run covers every request instead
of one prompt per item. The YAML holds references only and the key field
shows a masked prefix and last two characters, never the full key. On macOS
the single master item keeps the Security-framework access list that trusts
this app; the keyring crate holds it elsewhere.

The first release run adopts the old per-item keychain store: it enumerates
the old `katcpt` items, writes them all into `secrets.enc`, and only then
deletes them, so a failure at any step loses nothing. keyring platforms
cannot enumerate, so there each old item is adopted on its first read
instead. Dev starts fresh under its own service and data dir and never
touches release keys.

An ad-hoc signature changes on every compile and the system treats each
rebuild as a new application, so dev builds pin one identity:
`src-tauri/scripts/dev-cert.sh` creates a self-signed "KatCPT Dev"
certificate once per machine, and the cargo runner (`dev-sign.sh`, wired in
`src-tauri/.cargo/config.toml`) signs every dev build with it, keeping the
keychain grant across rebuilds. Release builds need a real signing identity
for the same reason.

## Code map

```text
src/
  main.tsx          chat entry: loads user data before the first render
  preferences.tsx   settings entry: skips the chat bundle and session index
  app/              all project code: chat shell, runtime, store, tools,
                    preferences sections, window and i18n plumbing
  components/       registry-owned: assistant-ui elements, shadcn base, icons
  hooks/            registry hooks
  lib/utils.ts      cn helper
  index.css         registry theme and styles
preferences.html    settings window document, at the repo root beside index.html
src-tauri/
  src/              Rust shell (below)
  tauri.conf.json   window, bundle, CSP and dev-server config
  tauri.dev.conf.json  dev identifier override, merged by `npm run tauri dev`
  capabilities/     plugin permissions for the main, preferences and chat-* labels
  scripts/          dev-only signing identity and the cargo runner that uses it
scripts/            install-time helpers (the Pyodide wheel cache)
```

Registry-owned paths are never hand-edited; the maintained i18n copies and
their rules live in [ui.md](ui.md). `App.tsx` is the chat shell only — the
thread-list sidebar plus `Thread`. Preferences is a separate window with its
own entry and document, never a view swapped in place.

The Rust shell is `lib.rs` (byte-mover commands, one-time migrations, the
models.dev catalog cache, setup and the app builder) plus five modules:
`workspace.rs` (session workspace reads and writes with path validation),
`git.rs` (the libgit2 sandbox), `secrets.rs` (the keychain master key and the
encrypted secrets file, including the macOS Security-framework FFI), `gh.rs`
(the GitHub CLI runner) and `chat_agents.rs`
(the window/agent registry and per-session run locks). The commands are
registered in `lib.rs`.

The larger frontend files are facades over focused modules. `runtime.ts` is
just the chat adapter: title generation lives in `session-title.ts`,
compaction summary prompts and checkpoint predicates in `compact.ts`,
`condensePage` in `webfetch.ts`, the `web_search` tool factory in
`web-search.ts`, and model resolution (`modelFor`, `resolveModel`,
`ModelRunConfig`) in `model-run.ts`; `runtime.ts` re-exports its public API.
`commands.tsx` composes `command-list.ts`, `command-run.tsx`,
`command-execution.ts` (the shared `threadRunningGuard` and
`isRunnableCommand` helpers over the per-session registry in
`command-runs.ts`) and `use-slash-menu.tsx`; the auto-compact trigger fires
at chat-run completion in `runtime.ts`.
`agent-section.tsx` and `models-section.tsx` are barrels re-exporting
`agent-edit-section.tsx` + `agent-list-section.tsx` and
`model-edit-section.tsx` + `model-list-section.tsx`. `error-message.ts`
exports the shared `errorMessage(cause)` helper used at every catch site.

## App state and Demo

The models.dev catalog and its cache are app state, not user data, like the
pending-deletions bookkeeping. The Demo is a normal provider shown only while
Preferences → About → Dev mode is on **in a dev build**; `readProviders` gates it
on `DEV_BUILD && devMode`, so release never surfaces the mock whatever the stored
flag. Its canned replies live in `demo-provider.ts`, with no runtime branch.

Dev mode itself is a diagnostic switch in every build: release starts off but
the user can turn it on. While on (or in any dev build), Cmd/Ctrl+Alt+I or F12
toggles the native inspector via the `toggle_devtools` command (the `devtools`
Cargo feature makes it available in release), and `error-log.ts` logs every
uncaught error and rejection with its full stack, cause chain and page context;
the render boundary adds the component stack, which names the crashing component
even in a production build.

## Windows

`main` is the launch chat window. Every extra conversation is another
webview of the same document with a unique `chat-<uuid>` label; a capability
glob covers the labels in `src-tauri/capabilities/default.json`. Each chat
window owns its runtime, agent and current session. A created window carries
its start in the URL: `?agent=<id>` for the agent, `?new=1` for a fresh
session and `?session=<id>` to duplicate an existing one. Only `main` writes
`activeAgentId` and `activeSessionId`, so the next launch restores the launch
window's pair and extra windows stay ephemeral.

The Rust `ChatAgents` registry (`chat_agents.rs`) maps each window label to
its agent and remembers the last focused window. The sidebar picker asks
whether another window already owns the selected agent: if so it focuses
that window and leaves this one alone; if not, this window switches.
Preferences → Agent Edit edits the last focused window's agent and follows
the same rule. When a chat window closes, the registry moves the "last
focused" slot to the most recently focused remaining window, so Agent Edit
never points at a closed window. Extra windows never change the launch
window's stored agent.

Preferences is a separate document (`preferences.html` at the repo root)
with its own entry, so the settings webview never parses the chat runtime,
transcript elements or highlighter bundles. Its webview is warmed in the
background once the launch chat window is idle and kept loaded: closing it
hides it. Settings stays alive while any chat window exists; closing the
last chat window destroys Preferences whether it is hidden or visible. A
second launch focuses any chat window, not only `main`. Window creation
lives in `src/app/windows.ts`; the cross-window broadcasts live in
`src/app/window-sync.ts`.

Duplicating a window opens the same session as a second view. A Rust
per-session run lock lets only one window send at a time; the second send
shows a visible error. Message flushes broadcast the session id and the idle
copy reloads the main thread, so the two views stay together. Session
sidecars broadcast structural changes (new session, rename, model, no-memory
mode) and other windows rescan the session index. The thread-list adapter only deletes
sessions it has already seen, so a stale window cannot wipe a conversation
another window just created.

`MirrorSync` (`src/app/window-mirror.tsx`, mounted in the viewport) makes two
windows on the same session a real-time mirror: the active window broadcasts
throttled repository state, composer draft and scroll offset. A run starts with
a full `thread.export()`, then sends only the changing tail message while the
active branch is unchanged; periodic full snapshots recover a window that joined
mid-run. The follower merges a delta into its local repository before
`thread.import()` (Dates revived), because import validation requires all
parents. It skips parsing/importing an unchanged repository, and the publisher
reuses the last serialization when only draft or scroll changed. Import neither
persists nor cancels a run, so the mirror is a view over the leader's runtime.
The scroll offset is read live from the viewport at publish time, not cached from
the last scroll event: a run-state/draft-triggered publish can fire before any
scroll event (fresh window) or right after a session switch, and a stale/zero
offset would yank the other window to the top. Applying a snapshot suppresses
local publishing briefly to avoid an echo loop; while the mirror is mounted the
disk-reload sync (`SessionMessagesSync`) and the per-session scroll restore stand
down so they do not remount the runtime or fight the mirrored scroll.

Sidebar activity is shared too: `session-activity.ts` publishes the active
session's running/waiting state (its own entry locally, other windows' via
`katcpt:session-activity`), so every window's thread list shows the same spinner
or breathing question mark for any visible session, not just the focused one.
The waiting flag derives from a running `question` tool-call in the messages, so
a mirror window sees it; the thread indicator uses the same derivation.

Opening a chat window is instant once a spare is warm: the launch window keeps
one hidden chat webview loaded (`scheduleChatWarmup`, the bundle already parsed).
`openChatWindow` adopts a ready spare — an `katcpt:adopt-window` event switches it
to the target agent/session without a reload, then it is shown and a new spare is
warmed. The spare announces readiness on mount (`isChatWarmup`), does not count
toward the live-window close logic, and is destroyed when the last real chat
closes. With no ready spare, a window loads fresh as before.

Chat windows start hidden so their blank first web frame never shows, and
the native background follows the light/dark slot. `main` is revealed from
Rust's setup only if the frontend has not revealed it after three seconds;
created chat and `preferences` windows have the same fallback in
`windows.ts`. Keep the reveal after React commits and update the native
background when the theme changes. Preferences skips the session index
(`initUserData({ sessions: false })`) because it never lists sessions;
removing an agent asks for it on demand.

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
one. Duplicate combos are kept so the row can name both owners; dispatch
takes the first action in display order. An unusable combo falls back to the
seed. New Session switches the current chat window in place, New Window
opens a fresh chat window, and Duplicate Window opens the current session as
a second view. The seeds are ⌘⇧O, ⌘N and ⌘⇧N; Preferences stays on ⌘,.

## Branding

`src-tauri/icons/source.png` is the master app icon (1024px, with alpha);
`npx tauri icon src-tauri/icons/source.png` regenerates the committed
platform set beside it. `public/favicon.png` is the flat, background-filled
logo used as the page icon. The Rust binary is named `KatCPT` (`[[bin]]` plus
`mainBinaryName`) so the menu bar and Dock show the product name rather than
the lowercase crate name; the npm package stays `katcpt`.
