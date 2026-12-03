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
from the catalog's capability data. The mock survives as a dev-mode Demo
provider behind Preferences → About → Dev mode, so fresh clones still work; a
release install requires a configured provider. Each session remembers the last
model it ran and reopens on it, while new sessions start on the agent's
default.

Requests run through Vercel AI SDK provider packages in the webview, HTTP via
Tauri's HTTP plugin so CORS never applies, wired into assistant-ui's AI SDK
runtime. Most providers ride the openai-compatible package with a base URL;
only the big native dialects (OpenAI, Anthropic, Google, Azure, Bedrock) get
their own packages.

### Web search and the OpenCode instance (decided)

The search UI landed first: the stock `elements-web-search` registry element
with its copy-only i18n treatment renders `web_search` tool calls standalone
in the reply, and the Demo rotation carries a mock search so the element is
visible without a backend. The composer's plus menu is now "Upload and
tools"; a web search toggle joins it as a menu item, per session and
remembered the way the model selection is.

Real search is powered by a standalone OpenCode instance running through the
OpenCode CLI, not a ported snippet: the app spawns `opencode serve` on a
loopback port with a scoped config, and the same instance powers the tools
and capabilities work mode grows later. The server exposes a search RPC
(`POST /api/websearch`, `GET /api/websearch/provider`), so a search never
needs a whole agent session. OpenCode's providers are Exa (keyless through
its hosted MCP endpoint, optional `EXA_API_KEY`), Firecrawl, Parallel,
Tavily, TinyFish and Claude-plan; `websearch.provider` in the config selects
one, `"random"` retries across providers on rate limits, and the
`websearch` permission defaults to ask, so the managed config allows it
headlessly. Our runtime gains a real executed `web_search` tool in the
`streamText` loop whose execute calls the instance, making search available
to every provider including the openai-compatible ones.

The instance starts lazily on first use and stops with the app; its config
lives beside the sessions directory, and optional search keys come from the
keychain as environment at spawn time, never plaintext. A missing CLI is
detected and explained in the UI rather than bundled. The request and
response shapes are verified against a throwaway instance before the
bridge is written.

Verified against opencode v2.4.3: `serve` takes a server password through
the environment, and every route wants Basic auth with user `opencode` and
that password. `POST /api/websearch` needs `{"query", "providerID"}` — the
provider is not inferred from the config on this route — and answers
`{data: {providerID, results: [{url, title, content}]}}`, content included
so the model can read the sources; keyless Exa serves it with no key
configured. The provider list stays empty until providers register, about a
second after `/api/info` answers, so the app gates instance readiness on the
list containing its provider, and a search that still hits
provider-not-found retries once. Loopback traffic rides a plain Rust socket
rather than the HTTP plugin: the app process can inherit proxy environment
from the dev terminal, which routed 127.0.0.1 through a proxy and stalled or
502'd instance requests. A dev watcher kill orphans the child, so the next
start reaps the recorded pid from `opencode-instance.json`.

## Next: work mode

Sessions gain a second way of running, not a second kind of session: mode is
not fixed per session, so one conversation can mix chat turns and work turns.
A toggle in the composer decides how the next run executes, and the per-run
config each transcript entry already carries is where the mode rides along —
no storage migration, no session-level mode field. Work mode is task-oriented
rather than conversational: longer-running agent work with tools and progress
a user can leave and return to. Its tools and capabilities run on the managed
OpenCode instance described above, so search and work share one engine. Its
UI reuses the registry elements and the Luma system; its runtime reuses the
same persistence path, so work turns survive restarts exactly like chat ones.

## Attachments: richer input

Image attachments are the first slice: the composer takes them, the transcript
keeps the data URL and no File handle, and every run replays them as image
parts. PDF, audio and video come next, each gated by the catalog's input
modalities the same way images are. They ride inline only up to a ~10MB raw
cap: history is replayed on every turn, so each attachment is re-sent with
every request, and Gemini's inline request ceiling is about 20MB total — a
transcript with a few files would blow past it. Inline also keeps a session
self-contained, with no upload state to reconcile after a restart.

DeepSeek is the exception that forces a separate upload layer: its document
input rejects inline file content and needs its Files API (`POST /files` with
`purpose=text_recognition` or `rich_layout_recognition`, parse up to 120
seconds, billed per page), after which the run references the returned
`file_id`. That is a provider-specific upload path, not another inline
encoding, so it lands as its own step once the inline formats exist. Gemini's
Files API is the opposite case and stays deferred: file URIs expire, and a
transcript that referenced one would break on the next replay. DeepSeek images
can stay inline: base64 `image_url` works there, with a 48MiB request body,
32MiB per image, and JPEG, PNG, GIF and WebP only.

## Later

Right-click gets its own interception layer: today a context click falls
through to the webview's own menu (Reload, Inspect Element), which is also
why automation must drive menus with left clicks only. Attachments become
files inside the session folder (`attachments/`) with the transcript
referencing names instead of embedding bytes. Multiple profiles
get a picker and per-profile stores. Backups grow an import path to match the
export, and session search arrives once there are enough sessions to search.
Nothing here is scheduled; each item enters the current phase only when the
user asks for it.
