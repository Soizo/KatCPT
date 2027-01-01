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

The store lives under the app data directory: `user-data.yaml` (live
`profiles` array with each Profile's `prefs` and `providers`, agent order per
profile, `activeProfileId` as stored cold-start default, and optional
`profileTrash` entries) plus one folder per agent inside its Profile's
namespace, `agents/<profileId>/<agentId>/`, holding its `agent.yaml` metadata,
its `system.txt` persona, its optional `system-extra.txt` persona addition,
its `reminders.txt` standing reminder, its optional non-executed `variables.ts`
script archive, and its sessions under `sessions/<id>/` with a `session.json`
sidecar (which
keeps the title and the last model; retired `noMemory` values are stripped and
rewritten out on index load) and an
append-only `messages.jsonl` transcript — settled messages append, a deleted
message adds a `delete` line and its children relink to the nearest surviving
parent (written as `update` lines before the `delete`), a crash-torn tail line
is skipped on read, and bloated logs compact on load. On replay `delete`
removes the id from the active list and clears its head; a later explicit
`append` for the same id re-adds it (message restore), while `update` for an
id not currently present is ignored.

`agent.yaml` also carries optional `disabledToolGroups` (group master pause)
and `avatar` (`twemoji:<code>` mapped to the `@twemoji/api` jsDelivr SVG URL via
`emojiToTwemojiValue` input conversion, an `https:` URL, or a PNG/SVG `data:`
URL; `normalizeAgentAvatar` in `agent-avatar.ts` filters values and
`agent-avatar-view.tsx` renders them; Kat seeds `KAT_DEFAULT_AVATAR` 🐈). Optional
`Profile.avatar` uses the same value format, `normalizeAgentAvatar` and view
component, but lives on the Profile in `user-data.yaml` (persisted via
`setProfileAvatar` in `user-data.ts`, never in `agent.yaml`).
`agent.yaml` carries the per-agent 10-switch `tools` block. New agents and
fresh seeds get the safe defaults (`websearch`, `fetch`, `filesRead`, `recall`,
`media`, `question` on; `python`, `git`, `filesWrite`, `filesDelete` off, see
[tools.md](tools.md) Tool gating); legacy stored 7-key `tools` or missing
`tools` normalize through `LEGACY_DEFAULT_TOOLS` (`python` expands to `python`
and `git`, `files` to all three file switches) so existing agents keep their
prior permissions. Its `connectors` block holds the per-agent switch for each
connected CLI (`github`, `mail`, `gmail`), defaulting on; the profile-level
connection still has to exist before the tool is offered. Placeholders resolve only by
literal left/right symbols: non-default `delimiters` (`{ open, close }`) live
in `agent.yaml`, and legacy regex `template.pattern` either converts via
`tryConvertLegacyDelimiters` or becomes inert read-only `legacyPattern`.
`defaultModel` is what new sessions start on; unset means "last used",
falling back to `lastModel` (the model the agent last ran, written by the
run). `reminders.txt` holds the optional standing reminder (`reminderTagged`
marks migrated/user templates; untagged legacy auto-defaults clear on load
and never re-apply automatically). `variables.ts` and `Agent.variables` are
inert archives: kept on disk and in backups/export for viewing and copying,
never read or executed by runtime.

Writes go through `atomic.rs`: a unique sibling temporary file is created
with `create_new`, flushed/synced and renamed over the target, never touching
an existing `<name>.tmp`, followed by `sync_parent_dir` (best-effort parent
directory fsync). `user-data.yaml` keeps a `.bak` written atomically via
`atomic_write` (never `fs::copy`); one app instance runs at a time, though it
may host many webviews.

Legacy flat `agents/<agentId>` folders migrate once per folder into
`agents/<profileId>/<agentId>` on `initUserData`/`reloadUserData` via native
`migrate_profile_folders` (idempotent: skips existing destinations, never
merges or overwrites, validates `safe_name` on both components) under
`STORE_IO_LOCK` + `SESSION_IO_LOCK`.

In `lib.rs`, `save_session_file`, `append_session_file`,
`replace_session_file_if_unchanged` and `remove_session` serialize on
`SESSION_IO_LOCK` and check `SessionTombstones` (process-local set keyed by
`profile\0agent\0session` where `profile` is `""` when omitted, seeded in
the builder and empty again after a restart; session commands take optional
`profile`, resolving `agents/<profile>/<agent>` when set and legacy
`agents/<agent>` when absent, and workspace/`workspace_git` commands take the
same optional `profile` so Python, git and file tools stay inside their
session's Profile folder).
Because `SESSION_IO_LOCK` lives in the shared Rust process, all chat
webviews' native session appends, saves, CAS replacements and deletes
serialize against one another across every Profile.

Store write sets go through native `save_user_store` under `STORE_IO_LOCK`
(then `SESSION_IO_LOCK`): it checks `user-data.yaml` exact-string CAS
(`expectedYaml`) BEFORE touching any file and returns `false` without side
effects on mismatch; on match it writes all changed agent files (null content
removes a file), removes `removeAgents` folders and writes `.bak` + YAML with
`atomic_write` in one locked batch, returning `true`. In JS,
`collectAgentStoreChanges(data)` in `agent-docs.ts` diffs per-profile folder
baselines (keyed `${profileId}:${agentId}`) and advances those baselines only
in `commit()` after native CAS returns `true`. `persist()` in `user-data.ts`
queues per webview and, on CAS conflict, re-reads disk, re-hydrates with fresh
baselines, runs `mergeUserDataThreeWay(base, local, disk)`
(`user-data-merge.ts`, recursive per-key/per-`id` merge where edits win over
stale deletes and unchanged-side local default `activeProfileId` yields to
disk) and retries under the fresh `expectedYaml` (bounded 8 attempts; sets
`saveFailed` on exhaustion). `syncUserDataFromDisk()` skips unchanged raw YAML
while `syncUserDataFromDisk(true)` (used by the cross-window event listener)
re-hydrates `agent.yaml` folders even when the id-only root YAML is identical,
and updates `persistedYaml`/`persistedData` baselines.
`remove_session` inserts the tombstone under the lock before `remove_dir_all`
and keeps it even if removal fails (returning a descriptive `Err`); missing
folders count as deleted. Tombstoned sessions refuse every append/save/CAS
with `"session was deleted"` before `create_dir_all`/`atomic_write` can
recreate the folder, while other sessions are unaffected. Load and delete are
reads, not blocked by tombstones.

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
never use the sandbox stay small. Deleting an empty session (or unmaterialized
draft) is immediate; deleting a non-empty session opens a confirmation
`AlertDialog` (`thread-list.aui.tsx`, rendered outside the menus so menu close
never unmounts it) with message count and size, keeping the dialog open with
the error if deletion fails. Session delete removes the workspace with it.
Deleting a message offers a 15-second Undo bar above the composer
(`message-undo.ts` / `message-undo-bar.tsx`): Undo persists the merged
repository via `writeSessionMessages` (replayed as `append` re-adding the
deleted id and `update` relinking children) and calls `aui.thread.import` to
clear runtime tombstones in memory, without dropping turns added meanwhile. The single-file export carries settings and
transcripts, not workspace bytes or API keys; the folder is the durable copy
of workspaces. `exportUserData` ensures the session index is loaded, flushes
pending session writes (failing export rather than shipping stale logs), and
reads with `compact: false` so exporting never compacts or rewrites a log.
Duplicating a session or forking from a message copies only the transcript;
the new session references the original session's workspace files.

Transcript persistence (`session-log.ts`) and sidecars (`session-index.ts`)
follow disk truth over optimistic memory. `readSessionMessages` returns a
cached repository immediately; otherwise `loadFromDisk` replays
`messages.jsonl` into `messageCache` and `persistedMessages` (the last-known
disk baseline) and compacts a bloated log with
`replace_session_file_if_unchanged` passing the exact `raw` string read. If a
local write filled cache during load, that cache wins and compaction is
skipped. CAS `false` (or failure) reloads disk once without compacting again
so new lines and the baseline match disk, unless a local write replaced the
cache meanwhile; `compact: false` never writes. `writeSessionMessages` diffs
against `persistedMessages` and queues one flush at a time per session:
settled flushes cancel timers and await `queueFlush`, rejecting with the
session id on failure (so `compactConversation` reports failure instead of
success), while update-only streaming diffs coalesce on a timer and retry in
the background. A flush updates `persistedMessages` only after
`append_session_file` succeeds, and catches failure of its trailing
`updatedAt` `writeSessionMeta` (flagging `saveFailed` only) so a landed
transcript is never re-appended. `invalidateSessionLogCache(id)` drops only
`messageCache` and `persistedMessages` for `id` (timers and flush chains
untouched) for use only while this window is idle for that session.

`writeSessionMeta` chains writes per session id, awaits `save_session_file`
before `sessions.set` (never leaving unsaved meta in the map), and on failure
calls `setSaveFailed(true)` + `emit()` and rethrows; the returned promise also
has a `.catch` attached so `void writeSessionMeta(...)` callers never cause an
unhandled rejection (same for `rememberSessionModel`). `removeSession`
optimistically deletes from `sessions` and calls native `remove_session`; on
failure it restores the prior meta, sets `saveFailed`, emits and rejects, and
only on success broadcasts `notifySessionMetaChanged`. In `compact.ts`, the
live-thread path exports `aui.thread.export()` after `thread.append` and
awaits `writeSessionMessages(sessionId, ...)` before returning `ok: true`.

The sidebar orders sessions by last activity (`updatedAt`, falling back to
`createdAt`). Because assistant-ui keeps the metadata it loaded, the chat
reloads the thread-list metadata when a write moves a session to the top or
changes its title, so a rename / auto-name in another window propagates.
Titles come from the profile's Namer service (`prefs.services.namer`); the
naming rules live in [runtime.md](runtime.md).

Software owns only the seeds in `defaults.ts` — once seeded, the stored copy
is the user's. Preferences → Data shows the path, reveals the file, reloads
after external edits, and exports a single-file backup. Startup and Reload
share one raw migration path: embedded inline sessions are written to their
session folders (sidecar last, after messages and formatted) before
`hydrateAgents` or `persist` can rewrite the YAML into agent ID references.
Existing valid sidecars win; migration failure rejects and leaves the YAML
untouched. Because the chat and
Preferences webviews keep separate caches, each write broadcasts
`katcpt:user-data-changed`; the other window re-reads the document with
`syncUserDataFromDisk(true)` (so name/avatar changes stored only in `agent.yaml`
land live) without touching session message caches or in-flight flushes. Catalog refreshes
broadcast `katcpt:catalog-changed` so the model picker in the chat window
picks up new names and capabilities.

## Profiles, per-window context and Trash

Tauri v2 command arguments are camelCase on the JS side unless the command
sets `rename_all` (e.g. Rust `to_trash: bool` requires `{ toTrash }`, not
`{ to_trash }`). Test `invoke` mocks enforce expected key names for any command
they handle.

A Profile is an independent workspace: own `prefs` (appearance, language,
shortcuts, services, search sources, connect flags), `providers`, `agents`
(and `activeAgentId`), and sessions stored under `agents/<profileId>/`.
Provider/search/connect/TTS keychain references are scoped by `profile.id`
(`providerKeyRef`, `searchKeyRef`, `githubConnectRef`, `mailAccountRefFor`,
`gmailAccountRefFor`, `ttsKeyRef` — Mail/Gmail refs are scoped per account
`id` under the Profile, with account id `"default"` mapping to
`connect-<pid>-mail` / `connect-<pid>-gmail`); new Profiles create fresh Kat (unique
agent id when `kat` is taken), empty `providers`, `DEFAULT_AGENT_TOOLS` and
cloned `DEFAULT_PREFS` — never another Profile's `keyRef`.

Per-webview binding lives in `user-data-state.ts` as `localProfileId` (null
falls back to stored `activeProfileId`). `activeProfile(data)` resolves
`localProfileId ?? data.activeProfileId` so every existing `readPrefs`,
`writePrefs`, `readAgents`, `writeAgents`, `readProviders` and keychain ref
helper targets only that webview's bound Profile. `setLocalProfileId` is a
silent setter; `switchLocalProfile(id)` sets and calls local `emit()` only
(never cross-window Tauri notify and never writes `activeProfileId`).
`main.tsx` binds `?profile=` (or stored default) before first paint;
`openChatWindow` always puts `?profile=` in new window URLs defaulting to the
opening window's `currentProfileId()`, so new windows inherit their opener's
Profile while cold-start main uses stored `activeProfileId`. Switching Profile
in a chat window (`ProfileSwitcher` at the bottom of the sidebar beside
Settings) calls `switchLocalProfile` plus `setDefaultProfileId` when in
`main`, and `ChatApp` swaps `agentId` to the Profile's `activeAgentId` and its
last active session (`activeSessionId` if present in index, else most recent
`readSessions`) while recreating `createSessionAdapter(agentId, profileId)`
(`storeKey` includes `profileId`). `ProfileSwitcher` disables profile items
while `thread.isRunning`, a session command run (compaction) is active, or
`session-activity` reports `running`/`waiting` (pending question).

Settings binds its own `localProfileId` to its target Profile (defaults to the
opening chat window's Profile passed via `?profile=` in `openPreferencesWindow`
URL, or `katcpt:preferences-open` Tauri event with
`{ profileId, section, agentId? }` (`agentId` preselects an Agent Edit target) when
reusing an already-open Preferences window). The header `ChoicePicker`
("Target Profile") calls `switchLocalProfile` and resets child editor ids, so
Models/Agents/Search/Services/Appearance edit only that target Profile; because
Settings changes emit only locally, changing target never moves chat windows
and never writes `activeProfileId` (data edits do broadcast via
`notifyUserDataChanged` on persist, syncing caches without changing bindings).
`Manage Profiles…` opens Preferences on the `profiles` section (`Profiles`
page in `profiles-section.tsx`, plus `Manage Profiles…` in bottom dropdown).
`Profiles` rows open the `profile-edit` child page (`profile-edit-section.tsx`,
editing by `profile.id` via `renameProfile` and `setProfileAvatar` regardless of
the target Profile); rename no longer lives inline on list rows.

Session index tracks `sessionProfiles` (`sessionId -> profileId`), rebuilt
atomically by scanning `list_sessions({ profile })` for every live Profile
and deduping by session id; `profileForSession(id)` (also re-exported from
`user-data.ts`) supplies `profile` on every session/workspace invoke so a
background session always writes to its own Profile's folder even while its
window displays another Profile. `readSessions(agentId)` filters to this
window's Profile for sidebars/adapters; `readProfileSessions(profileId,
agentId)` serves export and management counts; `exportUserData` exports live
Profiles only (never `profileTrash`).

Trash and deletion (`deleteProfile`, `restoreProfileFromTrash`,
`deleteTrashedProfileForever`, `profileKeysToDelete`):

- Last live Profile cannot be deleted (`profiles.length > 1` required;
  `isValid` requires non-empty `profiles`).
- Delete dialog (`AlertDialog`) shows agent/provider/session counts and a
  checkbox "Also delete API keys" defaulting unchecked.
- `deleteKeys: false` (default): keys stay in keychain; native
  `move_profile_folder({ profile, toTrash: true })` moves `agents/<pid>` to
  `profile-trash/<pid>` under locks and tombstones its sessions so in-flight
  writes cannot recreate live folders; folder move happens before YAML
  (`profileTrash` entry keeps full Profile metadata including `keyRef`s and
  `sessionCount`), rolling folder back on CAS failure. Restore moves folder
  back (`move_profile_folder({ profile, toTrash: false })`, which also clears its
  tombstones) and hydrates agents from the restored folder (seeding file
  baselines) BEFORE writing YAML so stub Trash agent entries never overwrite
  restored persona/reminder files. KeyRefs stay untouched throughout, so keys
  work immediately after Restore.
- `deleteKeys: true` (and Trash permanent delete): unshared Profile keys
  (excluding any `keyRef` still referenced by other live or Trash Profiles)
  must all be removed via `remove_secret` FIRST; any key failure throws and
  leaves Profile/Trash entry and folders untouched. Only after key deletion
  succeeds does YAML remove the entry (with followers detached) and native
  `remove_profile_folder` remove the folder and tombstone its sessions.

Appearance follow (`profile-appearance.ts`): `Prefs.appearanceSourceId` holds
only the source Profile id; `prefsForYaml` omits `theme`, `fonts`, `language`
and `shortcuts` from YAML for linked Profiles so values are never duplicated.
`readPrefs()` returns `resolveProfilePrefs` and memoizes on the follow-chain
`Profile` object references (referentially stable `useSyncExternalStore`
snapshot!). `writePrefs` routes through `storedPrefsForWrite` so linked local
appearance values are never overwritten by resolved source values. Cycles,
self-links and dangling targets are refused on write and sanitized on
`normalize`; unlinking copies current resolved values; deleting a source
(`detachFollowersOf`) detaches followers while retaining their current
resolved appearance. Settings General (`general-section.tsx` `GeneralSection`)
shows the Appearance Follow `ChoicePicker` (cyclic options excluded) as the
last `Interface` row and renders `SettingHelp helpKey="appearanceFollow"` when
linked (Fonts and Shortcuts pages also show that help line above their disabled
fieldsets). Only `APPEARANCE_FIELDS` lock on follow: `theme` and `language`
rows sit inside the disabled fieldset, while `sidebarCollapsed` (`Interface`)
and `autoCompact` (separate `Conversation` section) stay outside it and remain
editable on linked Profiles.

Agent move, copy and default (`user-data.ts`, UI in `agent-list-section.tsx` and
`profiles-section.tsx`): `ProfilesSection` non-default rows offer `Set as
Default` via `setDefaultProfileId`, which persists cold-start `activeProfileId`
through `applyAndPersist` without changing any window's `localProfileId`.
`copyAgentToProfile(sourcePid, sourceAgentId, targetPid)` clones only config
into target under a globally fresh `uniqueAgentIdFor` id (`<id>-copy`, path-safe
and ≤128 chars), deletes `activeSessionId`, suffixes name with i18n `(copy)`
when source and target Profile match, and commits via `applyAndPersist`
(`save_user_store` CAS) so only agent files are written — never `sessions/`,
transcripts or workspaces. `moveAgentToProfile(fromPid, toPid, agentId)` keeps
`agent.id` (so `session.json` `agentId` and `agent.yaml` `activeSessionId` stay
valid unchanged) and moves the whole folder including session `workspace/` via
native `move_agent_to_profile`. Before invoking it flushes this webview's
queued store writes and `flushSessionLogs()`; both JS `validateAgentMove` and
native code refuse self-target, missing profiles/agent, source `agents.length
<= 1`, target agent id collision or existing destination folder, and running
work (JS `getActivity`/`hasActiveCommandRun` plus native `SessionRuns` leases on
`${agentId}:${sessionId}` under TTL). Native command takes `STORE_IO_LOCK` then
`SESSION_IO_LOCK`, checks `user-data.yaml` exact-string CAS before touching any
file (returns `false` on mismatch with zero side effects; JS calls
`syncUserDataFromDisk` and retries up to 6 attempts), moves `src` to `dst` and
writes YAML with `.bak` (rolls folder rename back on YAML write failure), then
under the same locks tombstones source `(fromPid, agentId, sid)` keys and clears
target keys for moved sessions. After commit JS runs `reloadUserData()` (re-seeds
agent file baselines, reloads session index and `sessionProfiles`) and
broadcasts `notifySessionMetaChanged` and `notifyUserDataChanged`. Source
`activeAgentId` moves to the first remaining agent if the moved agent was
active; target `activeAgentId` is unchanged. Moved/copied `defaultModel`,
`lastModel` and session models keep their `provider/model` strings; the model
picker falls back to target's first enabled model when a provider is absent.
Agents list rows render `Move to…` / `Copy to…` in a stock More menu and expand
an inline target Profile `ChoicePicker` panel (no non-destructive dialog).

## Keychain and signing

Provider keys live in `secrets.enc` in the data directory: an AES-256-GCM
encrypted JSON map of reference → secret, written atomically (temp file +
rename) with a fresh random nonce per write. One random 32-byte master key
in the OS keychain unlocks it — service `katcpt`, account `master-key`, or
`katcpt-dev` when the bundle identifier ends in `.dev` (chosen by identifier,
not build profile, so `tauri dev --release` uses `katcpt-dev`) — and both the
key and the decrypted map stay cached in
process memory, so one keychain grant per run covers every request instead
of one prompt per item. The YAML holds references only and the key field
shows a masked prefix and last two characters, never the full key. On macOS
the single master item keeps the Security-framework access list that trusts
this app; the keyring crate holds it elsewhere.

Credential Gift (`credential-gift.ts`, `gift-credential-menu.tsx`, native
`copy_secret` in `secrets.rs`; UI label `Copy to Profile`): copies a secret from one live Profile to
another and keeps the source key. `copy_secret(fromRef, toRef)` runs inside
`with_store`'s single lock, clones the map, persists the encrypted file before
swapping memory (same durability order as `set_secret`), returns `false`
without writing when source is missing, and never sends plaintext to the
webview. Target always receives a secret in target's own canonical ref
(`providerKeyRefFor(target, id)`, `searchKeyRefFor(target, instanceId)`,
`ttsKeyRefFor(target)`, `githubConnectRefFor(target)`,
`mailAccountRefFor(target, accountId)`,
`gmailAccountRefFor(target, accountId)`) and target's `keyRef`
is pointed at that canonical ref — so two Profiles never share a mutable
`keyRef` (deleting a provider/search key on one cannot delete the other's),
`profileKeysToDelete` ownership stays accurate, and later edits on one side do
not affect the other. Rules per kind (pure `buildCredentialGiftPlan`):

- Provider (`ModelEditSection` Credentials row): target missing `id` gets a
  clone of source Provider (same `id`, `format`, `baseUrl`, models, enabled)
  with target canonical `keyRef`; target already has `id` updates only `keyRef`
  and refuses when `format` or `providerBaseUrl` differs from source (source key
  is never sent to a different endpoint). `keyRef` slots are never cleared.
- Keyed search source (`SearchEditSection` Credentials row, only `exa`,
  `firecrawl`, `tavily`, `http`): target same `id` updates only `keyRef` when
  `kind` and `url` match (otherwise refuses); missing `id` is cloned and
  appended at the end of target `search.sources` so fallback order is kept.
- TTS (`ReadAloudSettings` row): writes target `tts-<pid>` and sets target
  `prefs.services.tts.keyRef`; if normalized `baseUrl` differs, also copies
  source `baseUrl` and `model` only after confirmation (target voice, format
  and enabled stay target's). Source ref read for gift is `tts.keyRef` or
  `ttsKeyRefFor(source)` when unset.
- GitHub (`ConnectSection` row): copies to `connect-<target>-github` and sets
  target `prefs.connect.github.enabled = true`; target per-agent connector
  switches are unchanged.
- Mail (`MailEditSection` row, `source` carries `accountId`): reads source
  account by `accountId` (`keyRef ?? mailAccountRefFor`). Target matches an
  existing account by `username` (case-insensitive): if found, updates only
  that account's `backend`, `server`, `username`, `enabled = true` and
  canonical `keyRef = mailAccountRefFor(target.id, match.id)`; if not found,
  appends a new account with fresh `nextAccountId` (`"default"`,
  `"account-2"`, …) and target canonical `keyRef`. Copies the password to that
  target canonical ref. Never overwrites a different mailbox on target.
- Gmail (`GmailEditSection` row, `source` carries `accountId`): same shape,
  matching target accounts by `email` (case-insensitive, only when source
  `email` is known). Updates a matched account's `email`/`name` (keeping
  target `name` when set), `enabled = true` and canonical `keyRef =
gmailAccountRefFor(target.id, match.id)` (so gifting never leaves two
  Profiles sharing a mutable `keyRef` even when updating an existing target
  account whose `keyRef` pointed elsewhere), or appends a fresh account with
  target canonical `keyRef` and copies the OAuth bundle JSON there.
  Source `accountId` collisions with a different target mailbox never
  overwrite target's existing account. Target per-agent connector switches
  are unchanged for all three; target candidate overwrite checks inspect
  the matched account's current `keyRef` and its target canonical ref.

`inspectCredentialGift` checks `has_secret` on the source and target candidate
refs live. `GiftCredentialMenu` renders a trailing `SquareArrowUpRightExit`
icon trigger (inside
`InputGroupAddon` via `inInputGroup`, else `Button size="icon-sm"` in an action
row) and hides it when `has_secret` on the source ref is false or no other
Profile exists (source Profile excluded from targets). Opening the menu runs
`inspectCredentialGift` per target to show `New` / `Replace` / `Incompatible`
(incompatible items disabled). Picking a target closes the menu: empty
`confirmReasons` runs immediately, otherwise `GiftCredentialMenu` opens one
`AlertDialog` pinned to that clicked `targetProfileId` naming the target key
and/or TTS endpoint changes. `executeCredentialGift` re-runs
`inspectCredentialGift` (enforcing `confirmOverwrite` against current
data/secrets, never just UI state), copies secret first, then `applyAndPersist`
target YAML; on YAML commit failure it reloads disk and rejects so target's old
`keyRef` keeps its old key if it pointed elsewhere. Action errors go to the
parent section's existing error line via `onError`; success swaps the icon to a
brief `Check` with a `role="status"` announcement.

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
keychain grant across rebuilds. Published release bundles are unsigned by
policy; fixed identity here applies to dev builds, not public DMGs.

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
models.dev catalog cache, setup and the app builder) plus feature modules:
`workspace.rs` (session workspace reads and writes with path validation),
`git.rs` (the libgit2 sandbox), `secrets.rs` (the keychain master key and the
encrypted secrets file, including the macOS Security-framework FFI),
`cli_runner.rs` (shared file-backed CLI child runner with deadlines,
isolated scratch dirs and secret redaction), `gh.rs` (the GitHub CLI runner), `mail_cli.rs`
(the read-only Himalaya runner), `gmail_cli.rs` (the read-only gwscli runner and
OAuth token lifecycle), `session_runs.rs` (per-session run leases) and
`model_fetch.rs` (native model-URL egress and byte caps). The commands are
registered in `lib.rs`. Connector secrets live under Profile-scoped canonical
refs: `connect-<pid>-github` plus per-account Mail/Gmail canonical refs from
`mailAccountRefFor` / `gmailAccountRefFor` (`connect-<pid>-mail[-<accountId>]`
and `connect-<pid>-gmail[-<accountId>]` with `"default"` mapping to the
unsuffixed ref). `profileKeysToDelete` adds canonical refs for every account in
the Profile's `accounts` arrays, legacy `connect-<pid>-mail`/`gmail` refs and
any account `keyRef` starting with `connect-<pid>-mail`/`connect-<pid>-gmail`,
and excludes every canonical ref and `keyRef` still referenced by other live
Profiles (`stillUsed`).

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
Preferences → About → **Developer Tools** is on **in a dev build**; `readProviders`
gates the Demo provider on `DEV_BUILD && prefs.devMode`, so release never surfaces
the mock whatever the stored flag. Its canned replies live in `demo-provider.ts`,
with no runtime branch. Keyword/echo extraction drops the trailing
`<system-reminder>` text part (and attachment marker parts) that `toModelMessages`
appends to user turns, and joins multi-part user text with `\n`. Triggers match
keywords anywhere in that cleaned prompt (`echo …`
replays the remainder with GFM hard line breaks so newlines survive rendering; `slow`/`慢` and `fast`/`快` vary stream pacing;
`image`/`图片` emits native file parts plus data-URI markdown images; `python` and
`tool`/`工具` call a mounted tool and summarize the tool result on continuation,
embedding returned workspace image paths; `markdown` renders a kitchen-sink reply;
`prompt`/`上下文` dumps the full `doStream` options with long strings and binary
summarized; `env`/`环境` dumps webview environment fields; `reasoning`/`思考`
streams reasoning first). Inputs matching no trigger draw from a weighted random
mix: procedural multi-section markdown mashups (random topics, tables, code
languages, formulas, mermaid diagrams, tones and pacing, sometimes preceded by
reasoning), multilingual articles and polyglot/RTL/rare-script/glyph-atlas blocks
(`polyglot`/`多语言` triggers a combined specimen of them), classic fixtures,
varied galleries, and single or parallel calls to
mounted tools. Only a trailing tool message is treated as a
tool-continuation step so older tool results never hijack a new prompt.

**Developer Tools** (`prefs.devMode`) is a diagnostic switch in every build:
`DEFAULT_PREFS` seeds it from `DEV_BUILD` (on in dev builds, off in release) and
the user can toggle it anytime with no help text. While ON it arms Cmd/Ctrl+Alt+I
or F12 (`devtools.ts` checks `prefs.devMode`, not build mode) to toggle the native
inspector via `toggle_devtools` (the `devtools` Cargo feature makes it available
in release), shows both session `Dev` submenus in `thread-list.aui.tsx` (Copy
Session ID, Open Session Folder), and enables detailed diagnostics in
`error-log.ts` (`setDetailedErrorLogging` synced from `useWindowEffects` in
`window-effects.ts`) logging uncaught errors and rejections with full stack,
cause chain and page context; while OFF all three are disabled.

## Windows

`main` is the launch chat window. Every extra conversation is another
webview of the same document with a unique `chat-<uuid>` label; a capability
glob covers the labels in `src-tauri/capabilities/default.json`. Each chat
window owns its runtime, agent and current session. A created window carries
its start in the URL: `?agent=<id>` for the agent, `?new=1` for a fresh
session and `?session=<id>` to duplicate an existing one. Only `main` writes
`activeAgentId` and `activeSessionId`, so the next launch restores the launch
window's pair and extra windows stay ephemeral.

Each chat window owns its agent selection; choosing an agent in the sidebar
always switches the current window. Agent Edit targets the agent selected in
Preferences (chosen from the agent list or the editor's Agent selector).
Rust keeps only per-session run leases in `session_runs.rs`, not a window-focus
or window-agent registry. Extra windows never change the launch window's
stored agent.

Preferences is a separate document (`preferences.html` at the repo root)
with its own entry and is created only when the person opens it. Once opened,
closing it hides it while another chat window exists; closing the last chat
window destroys Preferences. Neither Preferences nor a spare chat webview is
prewarmed in the background. Window creation lives in `src/app/windows.ts`;
the cross-window broadcasts live in `src/app/window-sync.ts`.

Duplicating a window opens the same session as a second view. A Rust
per-session run lease lets only one window send at a time: `claim_session_run`
returns an unguessable process token, a 30s heartbeat renews its 5min TTL, and
heartbeat/release must match key + window label + token so an expired or
replaced owner cannot release the new owner's lock (`session_runs.rs`). The second send
shows a visible error. Message flushes broadcast the session id;
`SessionMessagesSync` in a window that is not running (`!thread.isRunning`)
calls `invalidateSessionLogCache(id)` first, then leaves delivery to
`MirrorSync` when the mirror is mounted, or otherwise reloads via
`aui.threads.reloadMainThread()` (never a blind cache read). Session sidecars
broadcast structural changes (new session, rename, model, custom metadata) and
other windows rescan the session index via `loadSessionIndex`.
`loadSessionIndex` scans into a local map, skips individual folders whose
sidecar fails `load_session_file` or `JSON.parse` (or fails shape validation),
and only then swaps the live `sessions` map contents —
so readers never observe a cleared map mid-scan and a `list_sessions` failure
rejects without altering the old map. The thread-list adapter only deletes
sessions it has already seen, so a stale window cannot wipe a conversation
another window just created.

`MirrorSync` (`src/app/window-mirror.tsx`, mounted in the viewport) mirrors
messages for windows on the same session, never composer drafts or scroll
offsets. State payloads carry `source`, `sessionId`, `seq`, `repo` (serialized
repository), `delta` and `running`; control payloads omit `repo` and carry
`requestFull` or `heartbeat` instead. No payload ever carries `draft` or
`scroll`. Two assistant-ui landmines drive its ownership rules: `thread.import`
replaces message object identities and clears `LocalThreadRuntimeCore`
roundtrip state (importing into a live local run drops every later token and
skips persisting the final reply), and `thread.isRunning` falls back to the last
message's `running` status when there is no local run (so an imported streaming
snapshot makes an idle follower report `isRunning: true`). Local run ownership
therefore comes only from `useAuiEvent` `thread.runStart` / `thread.runEnd`
(`localRunning`), never `thread.isRunning`.

Publisher rules: never publish while local `isLoading` (history load) is true;
never publish while following an active remote run unless `localRunning`; never
publish the unchanged `messages` array reference last installed by an import
(`lastAppliedMessages`, exact identity — no wall-clock suppression timer, so
slow follower renders cannot echo after a timer expires) or the unchanged
initial disk-loaded array (`loadedMessages`). Local non-run edits (compact,
delete, edit, undo) change `thread.messages` and debounce at 150 ms; a local run
publishes promptly on `runStart`, throttles to `STREAM_PUBLISH_MS` (1s) during
streaming, sends tail-only deltas while active-branch ids are unchanged within
5s, and publishes a full snapshot on `runEnd`. Publisher refs (`lastSent*`) are
never written by the receiver, and deltas only send when their JSON changed.

Receiver rules: never import while local `thread.isLoading` or `localRunning`
is true (local history load finishes by overwriting the repository; peer state
is pulled afterwards via `requestFull`). `seq` ordering is tracked per sender
`source`. Snapshots with `running: true` register `remoteRun`; heartbeats only
refresh its timestamp (long silent tool calls still keep ownership). While a
fresh `remoteRun` is active (`REMOTE_RUN_TTL_MS` without heartbeats/snapshots,
expired on a timer in case the runner window closed), only snapshots from that
source apply and the follower's own publishing is suppressed. Deltas merge via
`mergeMirrorDelta(aui.thread.export(), revived)`; when the merge misses a
parent/tail or a full request was needed after load, followers send a
throttled `requestFull` (500ms min gap) instead of dropping deltas forever.
`requestFull` is answered by idle peers not following a remote run, and
immediately by a locally running peer. After a successful `aui.thread.import`
(Dates revived via `revive`), `lastAppliedMessages` and `lastAppliedSnapKey`
record the installed array reference and snapshot key so unchanged snapshots
skip import and imported state never echoes back. While the mirror is mounted
(`isMirrorEnabled`), `SessionMessagesSync` skips `reloadMainThread` (it still
invalidates log caches on cross-window disk notifications while idle).

Sidebar activity is shared too: `session-activity.ts` records each window's
`{ running, waiting }` per session under that window's own `source` token and
merges with OR across windows (`bySource` + memoized `activity` map for stable
`useSyncExternalStore` snapshots), emitting on `katcpt:session-activity` only
when a window's own entry changes and notifying local listeners only when the
merged value changes. An idle window reporting `false` never clears another
window's running spinner, and `ActivityPublisher` releases only its own entry
on session switch or unmount. The waiting flag derives from a running
`question` tool-call in the messages, so a mirror window sees it too; the
thread indicator uses the same derivation.

`openChatWindow` creates a fresh chat webview carrying `agent`, `new` or
`session` URL parameters. Background chat instances do not exist, so
only user-created windows participate in close handling.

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

Shortcuts are stored per profile in YAML as canonical `meta+shift+k` lists and
matched by `window-effects.ts`; bare Option/Alt without ⌘ or Ctrl is rejected
so Option character input is never stolen, and standard Copy/Cut/Paste/Select
All/Undo chords are reserved (Select All is additionally handled at capture
phase by `select-all.ts` outside native fields; see [ui.md](ui.md)). Inside editable fields only ⌘ combinations
dispatch (Ctrl/Option editing chords pass through). Preferences → Shortcuts
uses explicit stock buttons: click a keycap to record, the trash button to
remove, `+` to append; Escape cancels, Backspace/Delete removes a recording
slot, and there is no drag-to-unbind. Recording a combo already held by another
action removes it there; hand-edited YAML duplicates stay visible as conflicts
and dispatch nothing until resolved (`actionForCombo`). An unusable stored
entry falls back to the seed. Actions: New Session, New Window, Duplicate
Window, Find in Session, Open Preferences.

## Branding

`src-tauri/icons/source.png` is the master app icon (1024px, with alpha);
`npx tauri icon src-tauri/icons/source.png` regenerates the committed
platform set beside it. `public/favicon.png` is the flat, background-filled
logo used as the page icon. The Rust binary is named `KatCPT` (`[[bin]]` plus
`mainBinaryName`) so the menu bar and Dock show the product name rather than
the lowercase crate name; the npm package stays `katcpt`.
