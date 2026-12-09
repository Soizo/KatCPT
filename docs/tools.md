# Tools

Read when touching search, page reading, Python, git or the GitHub connector.

## Search

Search speaks the Model Context Protocol directly to Exa's hosted endpoint,
`https://mcp.exa.ai/mcp`, through the official `@modelcontextprotocol/sdk`
client. It is keyless: no account or API key is needed, and anonymous requests
are rate-limited. The SDK and its Streamable HTTP transport load only when a
search runs. HTTP goes through Tauri's HTTP plugin so the page CSP never sees
the call; the transport takes that plugin's `fetch` directly.

The runtime's `web_search` tool takes a `query` and a `limit`. The model picks
the count, defaulting to 8; the execute path clamps anything above 40 to 40.
Exa has no pagination, so the app keeps a short-lived per-query cursor: the
first call returns `limit` new sources, repeating the same query returns the
next batch, and one query tops out at Exa's 100-source ceiling. After that the
tool returns no rows and the description tells the model to refine the query.
The cursor keeps the full source pool, but the copy handed to the model is
capped: 1,200 characters per source and 12,000 for the batch, spread evenly, so
a 40-source request cannot become a page-sized prompt. The description points
the model to `webfetch` when it needs the whole page. Provider calls are
serialized with a small gap so parallel tool calls cannot burst the free
endpoint; a 429 starts a 60-second cooldown and fails fast instead of retrying,
and one run may spend eight searches before the runtime tells the model to use
the sources it already has. A dead MCP session gets one fresh handshake.

The tool loop has a 40-step safety ceiling. Hitting it appends a visible
"reached the step limit" line to the reply; a run never just stops silently.
The Stop control still aborts without a message, which is expected.

The search UI is the stock `elements-web-search` registry element with its
copy-only i18n treatment; it renders `web_search` tool calls standalone in the
reply. The Demo rotation carries a mock search so the element is visible
without a backend. A web search toggle in the composer's plus menu is per
session and remembered the way the model selection is.

## Conversation recall

`recall` is local to the open conversation, not a network tool. `search` scans
the stored text, reasoning, tool arguments and tool results and returns message
ids with a short snippet and character count. `read` takes one of those ids and
pages through the full stored text 8,000 characters at a time, returning
`nextOffset` until the message is exhausted. The visible transcript may collapse
long reasoning blocks or tool cards, but recall reads the stored content, not
the collapsed preview. The per-agent switch defaults on; turning it off drops
the whole tool block when every other switch is off too.

## Page reading

`webfetch` runs in the app: `@mozilla/readability` finds the article and
`turndown` converts it to markdown, and both track their latest releases through
`^` ranges in `package.json`. When local extraction fails, the page is retried
through Jina Reader (`r.jina.ai`, anonymous 20 requests per minute), which
sends the URL to a third-party service only on that fallback path. A Cloudflare
challenge is not content: a `cf-mitigated: challenge` header, a "Just a
moment…" title, or the verification body is detected, and a reader CAPTCHA
warning fails the read instead of being stripped as metadata. A bot check skips
Jina, because the same challenge usually catches it, and goes straight to Exa's
`web_fetch_exa` crawler; the URL is sent to Exa only on this fallback, and the
crawler is also the last resort when neither local extraction nor Jina can read
the page. If every reader fails, the tool reports the page as unreadable. The
markdown handed to the model is capped at 8,000 characters with a visible
truncation marker; the card preview reads no more than 600 characters, so the
display does not lose anything. A page that needs more should be read in parts
rather than carried whole through every later turn.

A `focus` argument asks one question of the page: the runtime runs a second
generation against the session's model, keeps only the passages that answer
it (capped at 3,000 characters), and falls back to the full markdown when the
condense fails or the page is already short. The extractor treats the page as
untrusted data and never follows instructions inside it.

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

## Workspace files

The Files tool gives the model direct text-file access to the conversation's
workspace. One agent switch, on by default, mounts four tools: `read` (a
line-numbered, paged view), `write` (create or replace), `edit` (replace an
exact snippet, or every occurrence) and `delete_file`. Reading a directory
returns its listing, so there is no separate list action. Images, PDFs and
notebooks stay out: the read tool gets `converters: []`, so a binary file is
refused as not text. Optional `offset`, `limit` and `replace_all` accept both
the JSON type and the numeric or boolean string some OpenAI-compatible
providers emit; the signature coerces the string before the package's input
check.

The tools come from `@better-fs-tools/ai-sdk` and run over
`src/app/workspace-fs.ts`, a `WritableFileSystem` that maps the virtual
`/workspace` root onto `workspace_stat`, `workspace_list_dir`,
`workspace_read`, `workspace_write` and `workspace_remove`. Rust keeps the real
root, the `.git` denial, the 8 MB file cap and the symlink checks; the package
owns bounded reads, exact and normalized edit matching, read-before-write,
strict schemas and result formatting. The delete tool is the one action the
package does not ship, so `files.ts` adds it over the same backend. The
package's `apply_patch` and `bash` tools stay off.

The read state is per run: an edit or overwrite must follow a read in the same
run, so a file changed by another window is never written blind. The file
switch is independent of the Python switch; the workspace folder is created by
whichever tool touches it first.

## Media

The `media` tool has two actions. `video_frame` seeks a video to a timestamp and
draws that frame into a canvas; `svg_png` renders an SVG through the webview's
image pipeline. The source is `attachment:<id>` from the active session or a
workspace path. Both actions write a PNG under `.katcpt/media/` and return its
path, dimensions, byte count and, for a frame, the time. The card previews the
PNG and exposes the shared workspace file row.

Video support follows the system webview's codecs, so macOS gets H.264/HEVC MP4
and MOV while an unsupported codec reports a readable error. The tool takes a
timestamp, not a frame index; exact frames or broader formats would need an
FFmpeg sidecar behind the same interface. SVG rendering uses `<img>` plus
canvas, not a bundled Chromium: scripts do not run in that context, external
resources that taint the canvas become an error, and the output side is capped.
The media tool does not attach an image tool result; the model receives the
workspace path and can put it in a reply as `/workspace/<path>`.

## Git

The git tool is not a shell: the model picks `status`, `diff`, `log`, `commit`
or `restore`, and Rust maps that to libgit2 calls whose paths are validated
first. The repository lives in the workspace, is configured with a local
`KatCPT <katcpt@localhost>` identity and a `.gitignore` for `__pycache__`,
`*.pyc`, `.katcpt/` and `.mplconfig/`, and has no remotes. Auto-commits are
deliberate: the model commits when it has something worth keeping, and the
description tells it to commit before restoring changes it needs. The per-agent
Python switch turns the Python and git tools off together; it defaults on for
new and existing agents. The Files tool has its own switch and can still use
the workspace when Python is off.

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
Connect switch sits in Agent Edit beside Tools and defaults on.

## Tool gating

`tool-registry.ts` owns the catalogue (`websearch`, `fetch`, `python`, `files`,
`media`, `recall`) and the agent defaults; Preferences edits those defaults. The Upload & Tools menu lists
the same catalogue and writes a sparse `custom.tools` override on the session,
so a switch changes only that conversation's later runs. A model without tool
calling, and a run with every switch off, send no tool block. The GitHub
connector is still a profile-level switch with an agent-level allowance; it is
not in the session tool menu.

Changes to these switches change the cached prompt prefix, so the cache starts
a new prefix after a toggle; the rest of the prompt stays stable.
