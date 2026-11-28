# Roadmap

KatCPT grows in phases. Each phase ships complete and verified before the next
one starts; the phase in progress owns the current work, and everything else
waits its turn here instead of leaking into the code early.

## Now: user data and chat mode

The store is settled: preferences live in one hand-editable `user-data.yaml`
(profiles, prefs, agent catalog), and every session owns a folder
`sessions/<id>/` with a `session.json` sidecar and an append-only
`messages.jsonl` transcript — the format agent CLIs use regularly for session
history, chosen because history is machine-written, not preferences. Session ids
are globally unique, sessions belong to an agent, and the single-file era
migrates into folders on first launch. Chat is the only run mode today:
conversations persist, the last active one reopens, and rename, archive,
delete and auto-titles all write through the store.

What remains in this phase is the Chinese locale alongside English. The chat
itself became real: providers, keychain keys and the AI SDK runtime landed as
decided below. The desktop shell (traffic lights, drag regions, Luma markdown)
is done and only receives fixes.

### Model providers (decided, landed)

Providers are profile-level entries in `user-data.yaml`: id, display name,
request dialect, optional base-URL override, a keychain reference, an enabled
flag, and a model list with per-model toggles. The secret itself lives in the
OS keychain (macOS Keychain first, Windows Credential Manager and Linux
Secret Service later), never in plaintext in the YAML or a transcript;
keychain calls stay thin commands beside the file ones, and the preferences
key field is write-only — it shows whether a key is stored, never the key.

The provider catalog is app state, not user data: fetched on demand from
models.dev's open API, cached beside the sessions directory, with a
hand-curated seed in `defaults.ts` as the offline fallback. The full catalog
is listed whether or not we hold an account to test a provider;
authentication is API keys only — no OAuth or account linking.

Preferences gains a Models section: configured providers as rows, an
add-provider flow searching the catalog, and a per-provider editor (key,
base URL, fetch models, manual ids, per-model toggles). The composer picker
reads enabled models from the store, grouped by provider, with effort options
from the catalog's capability data. The mock survives as a built-in Demo
provider so fresh installs still work; the model selection stays
composer-only and is never persisted.

Requests run through Vercel AI SDK provider packages in the webview, HTTP via
Tauri's HTTP plugin so CORS never applies, wired into assistant-ui's AI SDK
runtime. Most providers ride the openai-compatible package with a base URL;
only the big native dialects (OpenAI, Anthropic, Google, Azure, Bedrock) get
their own packages.

## Next: work mode

Sessions gain a second way of running, not a second kind of session: mode is
not fixed per session, so one conversation can mix chat turns and work turns.
A toggle in the composer decides how the next run executes, and the per-run
config each transcript entry already carries is where the mode rides along —
no storage migration, no session-level mode field. Work mode is task-oriented
rather than conversational: longer-running agent work with tools and progress
a user can leave and return to. Its UI reuses the registry elements and the
Luma system; its runtime reuses the same persistence path, so work turns
survive restarts exactly like chat ones.

## Later

Attachments become files inside the session folder (`attachments/`) with the
transcript referencing names instead of embedding bytes. Multiple profiles
get a picker and per-profile stores. Backups grow an import path to match the
export, and session search arrives once there are enough sessions to search.
Nothing here is scheduled; each item enters the current phase only when the
user asks for it.
