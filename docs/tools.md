# Tools

Read when touching search, page reading, Python, git or the GitHub connector.

## Search and the OpenCode instance

Search is powered by a standalone OpenCode instance reached through the
OpenCode CLI, not a ported snippet: the app spawns `opencode serve` on a
loopback port with a scoped config, and the same instance powers the tools work
mode grows later. The server exposes a search RPC (`POST /api/websearch`,
`GET /api/websearch/provider`), so a search never needs a whole agent session.
OpenCode's providers are Exa (keyless through its hosted MCP endpoint, optional
`EXA_API_KEY`), Firecrawl, Parallel, Tavily, TinyFish and Claude-plan;
`websearch.provider` in the config selects one, `"random"` retries across
providers on rate limits, and the `websearch` permission defaults to ask, so the
managed config allows it headlessly. The runtime has a real executed
`web_search` tool in the `streamText` loop whose execute calls the instance,
making search available to every provider including openai-compatible ones.

The instance starts lazily on first use and stops with the app; its config lives
beside the sessions directory, and optional search keys come from the keychain
as environment at spawn time, never plaintext. A missing CLI is detected and
explained in the UI rather than bundled.

Verified against opencode v2.4.3: `serve` takes a server password through the
environment, and every route wants Basic auth with user `opencode` and that
password. `POST /api/websearch` needs `{"query", "providerID"}` — the provider
is not inferred from the config on this route — and answers
`{data: {providerID, results: [{url, title, content}]}}`, content included so
the model can read the sources; keyless Exa serves it with no key configured.
The provider list stays empty until providers register, about a second after
`/api/info` answers, so the app gates instance readiness on the list containing
its provider, and a search that still hits provider-not-found retries once.
Loopback traffic rides a plain Rust socket rather than the HTTP plugin: the app
process can inherit proxy environment from the dev terminal, which routed
127.0.0.1 through a proxy and stalled or 502'd instance requests. A dev watcher
kill orphans the child, so the next start reaps the recorded pid from
`opencode-instance.json`.

The search UI is the stock `elements-web-search` registry element with its
copy-only i18n treatment; it renders `web_search` tool calls standalone in the
reply. The Demo rotation carries a mock search so the element is visible
without a backend. A web search toggle in the composer's plus menu is per
session and remembered the way the model selection is.

## Page reading

`webfetch` runs in the app: `@mozilla/readability` finds the article and
`turndown` converts it to markdown, and both track their latest releases through
`^` ranges in `package.json`. When local extraction fails, the page is retried
through Jina Reader (`r.jina.ai`, anonymous 20 requests per minute), which
sends the URL to a third-party service only on that fallback path. If the
reader fails too, the tool reports the page as unreadable.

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
run, so multi-step work travels through files, which is also what makes the git
history useful. Limits: 8 MB per file, a 16 MB snapshot, a 30 second run, and a
24 MB write-back; a file over the limit is reported to the model instead of
silently dropped. Missing files, `..`, absolute paths, `.git` and symlinks are
rejected in Rust before a write or read leaves the session folder.

matplotlib uses the Agg backend, so figures are saved as PNGs under
`workspace/.katcpt/plots/` after the run even if the code never calls
`savefig`. The card previews image files and renders every produced file with
the assistant-ui File element; the transcript stores paths and sizes, and the
card reads bytes on demand through `workspace_read`. The File row's folder
action reveals the file in Finder (`reveal_workspace_file`); File's own
download link stays for attachments that do not live in a workspace. matplotlib
ships DejaVu only, so Chinese labels currently render as boxes; the tool
description asks for English labels until a small CJK font is bundled.

The assistant can put a generated image in its reply with
`![description](/workspace/path.png)`. `MarkdownText`'s image renderer maps that
prefix (and a bare `workspace/`) to the open session's workspace, reads the file
through `workspace_read`, and swaps in a blob URL; a missing file shows its alt
text instead of a broken-image icon. The tool description tells the model to
save an image first and reference it this way.

## Git

The git tool is not a shell: the model picks `status`, `diff`, `log`, `commit`
or `restore`, and Rust maps that to libgit2 calls whose paths are validated
first. The repository lives in the workspace, is configured with a local
`KatCPT <katcpt@localhost>` identity and a `.gitignore` for `__pycache__`,
`*.pyc`, `.katcpt/` and `.mplconfig/`, and has no remotes. Auto-commits are
deliberate: the model commits when it has something worth keeping, and the
description tells it to commit before restoring changes it needs. The per-agent
Python switch turns the tool, the git tool and the workspace off together; it
defaults on for new and existing agents.

## GitHub

Connectors stay CLI-first: the app runs the tool the person already has instead
of reimplementing a provider API. GitHub runs `gh`. The Connect page links to a
fine-grained token form; the token is stored in the OS keychain under a
profile-scoped reference and the YAML keeps only
`prefs.connect.github.enabled`. The Rust runner starts `gh` with that token in
its environment, a private `GH_CONFIG_DIR` so user aliases and extensions never
enter a model call, a neutral working directory, no interactive pager or
editor, a 60 second ceiling and a 32 KB output cap.

The read-only boundary is the token's GitHub permissions, not an argv allowlist
in the app: a fine-grained token with read metadata, contents, issues and pull
requests lets `gh` read and makes GitHub itself reject writes. Chat therefore
reads repositories, issues and pull requests but cannot create or change them.
The model-facing `github` tool takes gh's arguments as an array, so no shell
parses them; `toolkit.ts` mounts the card, and the runtime offers the tool only
while the connector is on and the active agent's Connect switch allows it. The
Connect switch sits in This Agent beside Tools and defaults on.

## Tool gating

`AgentTools` (`websearch`, `fetch`, `python`) and `AgentConnectors` (`github`)
gate the tool block per agent; a profile-level connector must also be
configured. Changes to these switches change the cached prompt prefix, so they
are fixed per agent and profile, never per session.
