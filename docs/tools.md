# Tools

Read when touching search, page reading, Python, git, the GitHub, Mail or
Gmail connectors or the interactive question tool.

## Search

Search speaks to a chain of user-configured sources, managed in Preferences →
Search: Exa, Firecrawl, Tavily, a SearXNG instance, a custom HTTP API or an
Exa-compatible MCP server. The Add menu lists the common sources (Exa,
Firecrawl, Tavily, SearXNG) first and puts Custom HTTP and **Exa-Compatible
MCP** under its **Advanced** group (`search-section.tsx`); Exa-Compatible MCP calls the
configured tool name (default `web_search_exa`) with the fixed Exa arguments
`{ query, numResults }` (stated on the tool placeholder in Search Edit).
The chain lives in `prefs.search.sources`, an ordered array
of source instances; the order is the try order, and several instances of one
kind are allowed (two SearXNG boxes, two keys of a vendor). Each instance keeps
its own API key in the encrypted secrets store under a profile- and
instance-scoped reference; the YAML holds no secret. The list sorts by drag
(the stock dnd-kit pattern) and a row opens Search Edit for that instance's
name, credential and connection. The old single-source shape migrates to a
one-entry chain keeping its stored key reference. Exa is the keyless default:
it speaks the Model Context Protocol directly to `https://mcp.exa.ai/mcp`
through the official `@modelcontextprotocol/sdk` client, needs no account, and
anonymous requests are rate limited. A stored Exa key switches it to the REST
API (`api.exa.ai/search` and `/contents`); Firecrawl (v2) and Tavily ride their
own REST search and extract endpoints. The SDK and its Streamable HTTP
transport load only when an MCP search runs. HTTP goes through Tauri's HTTP
plugin so the page CSP never sees the call. `search-provider.ts` resolves the
enabled sources into adapters (`resolveSearchChain`) and walks them in
`searchWithChain`; the adapters live beside it (`exa-search.ts`,
`search-firecrawl.ts`, `search-tavily.ts`, `search-searxng.ts`,
`search-custom.ts`), and the `web_search` tool factory is `web-search.ts`.

The tool takes a `query` and a `limit`. The model picks the count, defaulting
to 8; anything above 40 is clamped to 40, and Tavily's API caps it at 20. The
keyless Exa endpoint has no pagination, so the app keeps a short-lived
per-query cursor, scoped per profile: the first call returns `limit` new
sources, repeating the same query returns the next batch, and one query tops
out at Exa's 100-source ceiling. After that the tool returns no rows and the
model refines the query. The copy handed to the model is capped — 1,200
characters per source and 12,000 for the batch, spread evenly — so a 40-source
request cannot become a page-sized prompt; the description points the model to
`webfetch` for the whole page. Keyless Exa calls are serialized with a small
gap so parallel tool calls cannot burst the free endpoint; a 429 starts a
60-second cooldown and fails fast instead of retrying. There is no per-turn
search cap. A dead MCP session gets one fresh handshake.

The chain is the governor: a source that errors, answers 429 or cannot be
configured is skipped with its reason and the next enabled source tries; an
empty result set is a legitimate answer and stops the chain. Every REST
request carries its own deadline (30s, Firecrawl scrape 60s) so a hung provider
cannot stall the chain. When every source fails, the tool error aggregates
each source's reason. While a call runs, one quiet muted line above the card
names the sources tried so far (`search-progress.ts`, keyed by tool call id);
it disappears when the call ends and never enters the transcript.

The search UI is the stock `elements-web-search` registry element with its
copy-only i18n treatment. The Demo rotation carries a mock search so the
element is visible without a backend. The composer's web search toggle is
per session, remembered the way the model selection is.

## Conversation recall

`recall` is local to the open conversation's current branch, not a network
tool. Message search/timeline/read covers only content compaction hid from the
model: messages before the newest compaction checkpoint (excluding command
turns and checkpoints themselves). Post-checkpoint message text and
attachments all replay on their own messages, so they are in context and stay
out. Content still in context is neither searchable nor readable by message
id: `read` with an in-context `id` returns an error naming it, while an
unknown `id` is reported as missing. Separately, `action=read` with
`toolCallId` (no `id`) reads that settled tool call's original result text in
bounded chunks from anywhere in the branch — including folded large tool
results on post-checkpoint messages — omitting base64 image bytes and skipping
`recall`'s own results so reads never nest.

The index is a diet rather than a dump. Reasoning never rides, tool calls
appear only as the tool name, a whitespace-normalized args summary clipped to
120 characters and the result's kind (`result` or `error`) with its character
count — never the result payload — and recall's own earlier calls are dropped
so a result can never nest another result. Text, attachment text,
`[attachment name]` labels and image/file/data placeholders make up the rest.

Work in three steps, index first and full text last. `action=search` takes
`query` words and/or a local date range (`dateStart`/`dateEnd`), optional
`role`, `orderBy` (`relevance`, `date_desc` or `date_asc`, default
`relevance`), `limit` and 0-based `page`; every query term must appear,
whole-word matches are preferred per term with substring fallback (CJK
always substrings, case-insensitive), and the all-terms pool wins over partial
matches. Relevance ranks distinct term coverage first, then length-normalized
hit density, then recency. Rows carry `id`, `role`, `createdAt`, `localTime`,
`chars`, a short `snippet` and, when a query is present, `matchOffset` — the
first match in the entry. `search` returns 6 rows by default and at most 50,
with `total` counting all matching rows before pagination (the full filtered
count for a date-only search); a date-only search with no query returns every
filtered row in order. `action=timeline` browses without words and is always
chronological (it ignores `orderBy`): pick `position=first` or `last`, or
`anchor` as a message id or local time (the first entry not earlier than a
time is centered) with `depthBefore`/`depthAfter` (default 3, max 20), or a
date range with `page`/`limit` (default 10, max 50); `role` and
`dateStart`/`dateEnd` filter it too, one selector is required and `total` is
the filtered count. `action=read` takes a row's `id` and optional character
`offset` (default 0) plus `limit` (default 2,000, minimum 200, maximum
4,000); it returns `offset`, `chars`, the `content` chunk and `nextOffset`
while more remains, clamping the offset to the text. Pass `matchOffset` as
`offset` to jump straight to a search hit, and follow `nextOffset` only when
the whole entry matters. Folded tool placeholders print their `toolCallId` for
this direct `toolCallId` read path.

Date bounds are the user's local wall clock: `YYYY-MM-DD` spans that whole
local day inclusively, while `YYYY-MM-DDTHH:mm` is an exact minute bound
(start of that minute for `dateStart`, end for `dateEnd`). Malformed bounds
return an error instead of being ignored. Snippets read 80 characters before
and 120 after the anchor, or from the start of the entry for date-only and
timeline rows. The per-agent switch defaults on; turning it off drops the
whole tool block when every other switch is off too. A one-shot
`omitHistory` send never offers `recall` for that run (even with the agent
switch on) and leaves it out of that run's `{{tools}}` prompt variable.

## Page reading

`webfetch` downloads HTML through native `model_fetch_url` (`model_fetch.rs`)
and converts it with `@mozilla/readability` and `turndown`. Model-directed
downloads in both `webfetch` and `media fetch` share this native egress policy:
only http/https without embedded credentials, localhost/`.local` refused,
DNS answers checked for loopback/private/link-local/ULA/CGNAT/multicast and
IPv4-mapped addresses, the connection pinned with `.resolve` to the verified
IP (system proxy bypassed so pinning cannot be sidestepped), every redirect
re-checked manually (max 5), and bytes streamed under a hard byte cap (4 MB
for HTML, 10 MB for media) with a bounded total timeout. When the direct read
fails, comes back
empty, or hits a bot check, the page is retried through the search chain's
`extract` capabilities in order — Exa's crawler (keyless MCP or keyed REST),
Firecrawl's scrape or Tavily's extract. Sources without an extract are skipped
with a reason, so SearXNG, custom HTTP and custom MCP entries never read pages.
Only the page URL is sent to a source, and only on that fallback path. A
Cloudflare challenge is not content: a `cf-mitigated: challenge` header, a
"Just a moment…" title, or the verification body is detected, and a challenge
page returned by the crawler fails that attempt instead of being passed on as
content. If every reader fails, the tool reports the page as unreadable with
each reader's reason. The markdown handed to the model is capped at 8,000
characters with a visible truncation marker; the card preview reads no more
than 600 characters. A page that needs more should be read in parts rather
than carried whole through every later turn.

A `focus` argument asks one question of the page: `condensePage` in
`webfetch.ts` runs a second generation against the session's model, keeps
only the passages that answer it (capped at 3,000 characters), and falls
back to the full markdown when the condense fails or the page is already
short. The extractor treats the page as untrusted data and never follows
instructions inside it.

## Python workspace

The Python tool runs CPython 3.14 compiled to WebAssembly (Pyodide 314) in a
module worker, not on the host. The worker has no DOM and no host file
system; during user code the client removes the worker's `fetch`,
`XMLHttpRequest`, `WebSocket` and `EventSource` globals, and a Python
`sys.meta_path` finder refuses `js`, `pyodide_js`, `pyodide`, `micropip`,
`pyodide_http`, `webbrowser` and the package installers. `numpy`,
`matplotlib` and `sympy` are installed; `pandas` and `scipy` are not, so the
tool description says so and the model falls back to the standard library.
Network globals return between runs so Pyodide can load the wheels an import
needs. The `python` switch mounts only `python`, never `git`; defaults and
legacy expansion live in Tool gating.

The npm package carries the core runtime; the optional wheels are fetched
once by `scripts/fetch-pyodide.mjs` into
`node_modules/.cache/katcpt-pyodide` (`postinstall`) from the version's own
lock file. Both downloads and cached wheels are verified against the lock's
SHA-256 (`scripts/pyodide-closure.mjs`); a bad mirror falls back to the next,
and a bad cache is redownloaded. `vite.config.ts` serves that directory at
`/pyodide/` in dev and refuses `closeBundle` unless the exact dependency
closure is complete and hash-valid, then copies only those lock files into
`dist/pyodide`, so the installed app never
reaches the CDN. Its `optimizeDeps.include` also pre-bundles `pyodide` before
the worker's first request; late discovery during a Python run would reload
the whole development page. The CSP therefore allows `'wasm-unsafe-eval'`:
it permits WebAssembly compilation and does not re-enable JavaScript `eval`.

A run copies the session's `workspace/` into the worker's in-memory
`/workspace`, executes, and sends back only added, modified and deleted
files; the main window attempts every write and deletion independently and
reports only operations that actually landed (errors name each path that
failed). Python globals, user modules from `/workspace` and environment
mutations do not survive a run (`sys.path` is deduplicated to one
`/workspace` entry), so multi-step state travels through files. A failed
Pyodide boot clears the cached boot promise and marks the worker result
`fatal`, so the client terminates it and the next run spawns a clean worker.
Limits: 8 MB per file, a 16 MB snapshot, a
30 second run, a 24 MB write-back, and 40,000 characters each for stdout,
stderr and the result or error text; a file over the limit is reported to
the model instead of silently dropped. Missing files, `..`, absolute paths,
`.git` and symlinks are rejected in Rust before a write or read leaves the
session folder.

matplotlib uses the Agg backend, so figures are saved as PNGs under
`workspace/.katcpt/plots/` after the run even if the code never calls
`savefig`. The card previews image files and renders every produced file
with the assistant-ui File element; the transcript stores paths and sizes,
and the card reads bytes on demand through `workspace_read`. The File row's
folder action reveals the file in Finder (`reveal_workspace_file`).
matplotlib ships DejaVu only, so Chinese labels currently render as boxes;
the tool description asks for English labels until a small CJK font is
bundled.

The assistant can put a generated image in its reply with
`![description](/workspace/path.png)`. `MarkdownText`'s image renderer maps
that prefix (and a bare `workspace/`) to the open session's workspace, reads
the file through `workspace_read`, and swaps in a blob URL; a missing file
shows its alt text instead of a broken-image icon.

## Workspace files

`read`, `write`, `edit` and `delete_file` give the model direct text-file
access to the conversation's workspace. Three switches gate them:
`filesRead` mounts `read` (a line-numbered, paged view), `filesWrite` mounts
`write` (create or replace), `edit` (replace an exact snippet, or every
occurrence) and `read`, and `filesDelete` mounts `delete_file`. Reading a
directory returns its listing, so there is no separate list action. Images,
PDFs and notebooks stay out: the read tool gets `converters: []`, so a binary
file is refused as not text. Optional `offset`, `limit` and `replace_all`
accept both the JSON type and the numeric or boolean string some
OpenAI-compatible providers emit; the signature coerces the string before
the package's input check.

The tools come from `@better-fs-tools/ai-sdk` and run over
`src/app/workspace-fs.ts`, a `WritableFileSystem` that maps the virtual
`/workspace` root onto `workspace_stat`, `workspace_list_dir`,
`workspace_read`, `workspace_write` and `workspace_remove`. Rust keeps the
real root, case-insensitive `.git` and Windows alias denial, the 8 MB file cap
(pre-checked before base64 decode) and symlink containment checked before
parent creation. Writes use the shared unique-temp `atomic.rs` helper so an
existing `<name>.tmp` is never overwritten. The package owns bounded reads,
exact and normalized edit matching,
read-before-write, strict schemas and result formatting. The delete tool is
the one action the package does not ship, so `files.ts` adds it over the
same backend. The package's `apply_patch` and `bash` tools stay off.

The read state is kept per conversation across runs: an edit or overwrite
must follow a read of the file, but a read from an earlier run counts, so a
file read once stays editable later without re-reading. The map holds at
most 32 sessions and refreshes the oldest entry on use; the package's own
store adds an entry cap and a TTL. File switches are independent of each
other, of Python and of Git; the workspace folder is created by whichever
Python, git or file tool first touches it.

## Git

The git tool is not a shell: the model picks `status`, `diff`, `log`,
`commit` or `restore`, and Rust maps that to libgit2 calls whose paths are
validated first. Every action's output is capped at 60,000 characters with
a visible truncation marker. The repository lives in the workspace, is
configured with a local `KatCPT <katcpt@localhost>` identity and a
`.gitignore` for `__pycache__`, `*.pyc`, `.katcpt/` and `.mplconfig/`, and
has no remotes. Auto-commits are deliberate: the model commits when it has
something worth keeping, and the description tells it to commit before
restoring changes it needs. `git` has its own switch, independent of `python`
and of the file switches: either tool can run with the other off, and both
use the same workspace when enabled. Defaults and legacy migration rules
live in Tool gating.

## GitHub

Connectors stay CLI-first: the app runs the tool the person already has
instead of reimplementing a provider API. GitHub runs `gh`. The Connect page
links to a fine-grained token form; the token is stored in the encrypted
secrets store under a profile-scoped reference and the YAML keeps only
`prefs.connect.github.enabled`. The Rust runner (`gh.rs`) starts `gh` with
that token in its environment, a fresh per-call `GH_CONFIG_DIR` that is
removed afterwards, a neutral working directory, no interactive pager or
editor, a 60 second ceiling and a 32 KB output cap. Non-empty token text is
redacted from stdout/stderr before truncation.

The model-facing boundary is a fixed set of structured actions in Rust:
`repo_view`, `issue_list`, `issue_view`, `pr_list`, `pr_view`, `pr_diff`,
`search_repos` and `search_issues`. Rust validates `owner/name`, numeric
issue/PR numbers, 1..100 limits and `open`/`closed`/`all` states and builds
fixed argv and `--json` fields (`pr_diff` emits unified diff). Search queries
sit after `--` so they cannot inject flags. Arbitrary gh argv, `api`, `auth`,
`alias`, `config`, `extension`, write subcommands, persistent aliases and
extensions are unavailable; a fine-grained read token remains account-level
scoping, not the command sandbox. Historical transcript cards with legacy
`args` arrays still render their stored command text. The runtime offers the
tool only while the connector and the agent's Connect switch are on.

### Shared CLI process runner

`src-tauri/src/cli_runner.rs` runs `gh`, `himalaya` and `gwscli` with stdin on
`/dev/null` and stdout/stderr redirected to files inside a unique per-invocation
`run-*` directory (with `work/` and `scratch/` subdirectories) under the
connector's app-data folder (never pipes, which can fill and deadlock), a
wall-clock deadline, secret redaction applied to both streams before any
caller or truncation sees them, and removal of the whole `run-*` directory on
every exit path. Binary lookup honours an optional path env override, `PATH`,
standard Homebrew/system directories and `~/.local/bin`/`~/bin`. Arguments and
environment values containing `{SCRATCH}` are replaced with the run's scratch
directory path. Extra scratch files are written mode 0600 on Unix.

## Mail

Mail is read-only through Himalaya 3 (`himalaya`), model-facing tool `mail`
(`src/app/mail.ts`, `mail_cli.rs`, `mail-tool.tsx`). A Profile binds multiple
Mail accounts in `prefs.connect.mail.accounts`, each `{ id, enabled, name?,
backend, server, username, keyRef? }` holding non-secret fields only; the
password/app password/JMAP token lives in `secrets.enc` under
`account.keyRef ?? mailAccountRefFor(profileId, account.id)` where
`mailAccountRefFor` maps `"default"` to `connect-<pid>-mail` (so legacy
`{ enabled, backend, server, username }` blocks normalize to one `"default"`
account keeping their stored password in place) and other ids to
`connect-<pid>-mail-<accountId>`. Account `id`s are unique per array, ≤32 chars
and `[A-Za-z0-9][A-Za-z0-9_-]*` (`isValidAccountId` in `connect-accounts.ts`);
`normalize` dedupes by `id` and drops unsafe ids or malformed `keyRef`s.
`server` is normalized and validated in Rust: IMAP accepts `imaps://` (default
port 993) or `imap://` with `imap.starttls = true` forced (default 143), never
cleartext without STARTTLS, and rejects URL userinfo, query, fragment or
non-root path; JMAP accepts only `https://` URLs without
userinfo/query/fragment. Usernames are 1..320 characters without control
characters.

The single `mail` tool mounts only while `mail` is in `enabledConnectors`
(at least one account with `enabled: true` and non-empty `server` and
`username`, and agent `connectors.mail` true). `mailTool(accounts)` receives
every enabled account in Connect order; there is no default account. All
enabled mailboxes are simultaneously visible to the model: `MailArgs.account`
(optional `string | string[]`) scopes a call or filter to mailboxes through
`selectTargetAccounts` — omitted, blank or `"all"` targets all enabled
accounts, and explicit selectors (one string, comma-separated string or
array) match case-insensitive `username` first, then `id`, then `name` (a
whole-string match beats comma splitting). `selectTargetAccounts` dedupes by
`id`, returns targets in roster order, and fails the whole call on any unknown
token (naming valid accounts, never silently dropping a mailbox from a shared
filter) without invoking Rust. Only when more than one enabled account exists
does the description append a deterministic roster (`id`, `username`,
`server`, optional `label`) plus simultaneous-filter and ID-scope rules.

`execute` strips `account` from `input` before calling `mail_cli`
(`MailCliInput` denies unknown fields) and invokes per target with
`{ reference, connection: { backend, server, username }, input }` in parallel
(`Promise.all`). One target returns `{ output, account: { id, label } }` or
`{ error, account }`. Multi-target `mailbox_list`, `envelope_list` and
`envelope_search` apply the same filter on every target at once and return
`{ accounts: [{ account, data?, output?, error? }] }` (`data` holds parsed
himalaya JSON when stdout parses cleanly, else `output` string; one account's
failure never hides another's results). Multi-target `message_read` is an ID
lookup: it checks all targets in parallel and returns the single matching
account's `{ output, account }` (or `accounts` if several match), returning
one aggregated `{ error }` only when no selected account has that id.

Preferences → Connect shares one information hierarchy across GitHub, Mail and
Gmail (`connect-shared.tsx`, `PreferencesSection`): the legend carries brand
icon + name + an `outline size="sm"` header action (`Create Token` on GitHub
while disconnected, `+ Add Account` on Mail/Gmail). `EnabledSwitch` lives in
`preferences-section.tsx` and is shared with Models and Search list rows. Accounts/credential fields
are the primary body; CLI dependency status is a quiet 12px footer
(`CliStatusRow`) rendering just the binary status string (e.g.
`gwscli 1.0.24…`) in faint `text-muted-foreground/70` as a `CopyTextButton`
(click text to copy the value, no icon) when healthy, and plain muted text +
an `outline` `Install` button only when missing.
GitHub renders one horizontal Token `InputGroup` row with inline `Connect` in
`InputGroupAddon` (connected state: right-aligned `Connected as` + `ReadOnlyPill`

- `outline` `Disconnect` + `GiftCredentialMenu`). Account cards omit duplicate
  service icons and per-card dimmed actions: grip, title, then a subtitle pairing
  connection status with custom label/server (`Not connected · …`), then an
  explicitly labeled `EnabledSwitch` (`Enabled` text + `enabled` Switch) separate
  from connection status, plus full-contrast Edit and Remove ghost icon buttons.

Preferences → Connect → Mail renders the account `ItemGroup`/`Item` list
(`mail-connect-fieldset.tsx`): dnd-kit drag order (controls roster and card
order only, with no Default pill), the labeled `EnabledSwitch` (`enabled`)
that alone controls model visibility, Edit and Remove buttons and an `Add
Account` header action that appends a disabled `imap` draft
(`nextAccountId`: `"default"`, then `account-2`, `account-3`, …) and opens the
`mail-edit` subpage (`mail-edit-section.tsx`, child of
`connect`, `SectionId` `"mail-edit"`). Remove confirms in an `AlertDialog`,
calls `remove_secret` on the account's ref and drops the entry (keeping YAML
and secret removal in sync: YAML drops the entry only after secret removal
succeeds). Mail Edit persists `name` live and holds `backend`, `server` and
`username` as local form drafts so half-typed servers never reach runtime;
Connect commits them together with `enabled: true` only after `mail_cli_check`

- `set_secret` succeed (typed password), or after `mail_cli_status` verifies
  the stored secret when left blank with a saved password. Disconnect removes
  the stored password and sets `enabled: false`. Status probes never write
  `enabled` — only Switch, Connect, Disconnect or Remove change it.

Each invocation generates a TOML config via `toml` crate serialization with
one `katcpt` account (`default = true`, only the selected `imap` or `jmap`
backend) and runs himalaya with `-c {SCRATCH}/config.toml -b <backend>
--log-level off --json` plus `scratch_env = HOME` and an isolated
`XDG_CONFIG_HOME`, so user himalaya config files are never merged. The TOML
never contains a password: `imap.sasl.plain.password.command` or
`jmap.auth.bearer.token.command` is fixed argv `["/bin/sh", "-c", "printf '%s'
\"$KATCPT_MAIL_PASSWORD\""]`, and the secret rides only in the child
environment. Passwords containing NUL or newlines are rejected.

Fixed structured actions (all reject fields they do not accept and build
`--key=value` arguments):

| Action            | Himalaya subcommand and flags                                                                                                    |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `mailbox_list`    | `mailbox list`                                                                                                                   |
| `envelope_list`   | `envelope list` with optional `--mailbox=…`, `--page=` (1..1,000,000, default 1), `--page-size=` (1..50, default 20)             |
| `envelope_search` | `envelope search` with the list flags, `--sort=newest-first` and query after `--` (required, ≤1000 bytes, no control characters) |
| `message_read`    | `message read` with optional `--mailbox=` and `<id>` after `--` (required, ≤256 bytes)                                           |

`message_read` never passes `--seen` or `--raw`, so it leaves read flags
untouched and returns the decoded text view plus attachment metadata (part
id, role, MIME type, filename, size); attachment bytes are not downloaded.
Every call has a 60 s ceiling and 32 KB output cap after password redaction.
Himalaya exits `3` on partial pages that still print a valid JSON listing;
`mail_cli` accepts exit `3` only when stdout parses as JSON with an
`envelopes` or `mailboxes` field, otherwise returning the JSON `error` or
clean stderr/stdout. `mail_cli_check` runs `account check --backend <b>` (30 s
ceiling, exit 3 report parsed for backend `error` text) before saving a new
password. Mailbox/mail text is declared untrusted in the tool description.

## Gmail

Gmail is read-only through Google's official `gwscli` CLI (not the community
`gws` tool, and not `gog`, whose REST-direct calls fall outside Google's
agent terms). The model-facing tool is `gmail` (`src/app/gmail.ts`,
`gmail_cli.rs`, `gmail-tool.tsx`). This matches Google's Workspace AI Tools
Addendum rule (effective 2027-02-01) that AI-driven tools reach Workspace data
through Google MCP servers or `gwscli`.

Prerequisites: the person creates a Google Cloud OAuth 2.0 **Desktop** client
with **Use this client for an AI-powered agent** enabled and downloads its
client JSON, with `gmail.googleapis.com` and `gmailmcp.googleapis.com`
enabled on that project. The Connect page's **Create OAuth Client** button
opens Google's Personal Mode setup link (`clientType=desktop&isAgent=true`);
**Choose OAuth Client JSON…** picks the file through the dialog plugin
(`dialog:allow-open` in `capabilities/default.json`) and starts sign-in.
`read_client_credentials` checks file size ≤1 MB, JSON shape and a
`.apps.googleusercontent.com` client_id, and reads `client_id` / `client_secret`
straight from the selected JSON (`installed`/`web` or flat). Sign-in **never**
runs `gwscli auth setup`/`auth login` or reads `token.json` — gwscli's private
token cache omitted `refresh_token` even after consent succeeded, and its
format is not an interface to build on. `gwscli` is used only for Gmail data
commands (`GWSCLI_OAUTH_TOKEN`) and `version`.

OAuth sign-in is a standard authorization-code + PKCE loopback flow run by
KatCPT itself (no temporary files at all):

1. Bind `std::net::TcpListener` on `127.0.0.1:0`, build `redirect_uri` as
   `http://127.0.0.1:<port>/`, generate a random 32-byte PKCE verifier and
   state (base64url, no padding) and SHA-256 `code_challenge`. Build the
   authorization URL at `https://accounts.google.com/o/oauth2/v2/auth` with
   `response_type=code`, `scope` set to the read-only scopes, `access_type=offline`,
   **`prompt=consent`** (forces Google to issue a refresh token on every
   sign-in, not just the first), `state`, `code_challenge` and
   `code_challenge_method=S256`, and open it immediately via `opener`.
   Per-reference login registry plus `Arc<AtomicBool>` cancellation supports
   the Cancel button (`gmail_oauth_cancel`) and cleanup on unmount; a second
   concurrent login for the same reference is refused. `LoginGuard` removes
   the registry entry on every exit.
2. Loopback listener (300 s cap, checked every 100 ms) ignores favicon/other
   paths and wrong-state requests (answering 204/400 without aborting the real
   session), handles `error=…` callbacks as denial errors, verifies `state`,
   returns the `code` and serves an "Authorization successful!" page.
3. Rust POSTs `grant_type=authorization_code`, `code`, `redirect_uri`,
   `client_id`, `code_verifier` (and `client_secret` when non-empty) directly
   to `https://oauth2.googleapis.com/token` (20 s, no redirects) and reads
   `refresh_token` from the Google JSON response. If `scope` is present every
   scope must be in the read-only allowlist.
4. Before storing anything, Rust exchanges the refresh token and runs a live
   `gmail list_labels` check (30 s). Only after both succeed is
   `{ clientId, clientSecret, refreshToken }` written to `secrets.enc` under the
   login's `reference` (the account's `gmailAccountRefFor` ref). The refresh
   token and client secret never cross into the webview during login or tool
   calls.

`gmail_cli` refreshes tokens in Rust (reqwest rustls, 20 s timeout,
`redirect::Policy::none()`, form-urlencoded POST to the fixed Google token
endpoint). If the response includes `scope`, every space-separated scope must
be in the read-only allowlist. Access tokens are cached in process memory per
reference and invalidated when the stored refresh token changes, with a 60 s
expiry margin; a rotated `refresh_token` from Google is persisted back via
`set_secret`. Each gwscli child runs on a fresh isolated `HOME` (and
`XDG_CONFIG_HOME`) with `GWSCLI_OAUTH_TOKEN=<access token>` in its
environment — never on argv — and the token is redacted from captured output.
Tool timeout is 60 s.

### Gmail multi-account binding and model routing

A Profile binds multiple Gmail accounts in `prefs.connect.gmail.accounts`,
each `{ id, enabled, name?, email?, keyRef? }`. Legacy `{ enabled: true }`
normalizes to `[{ id: "default", enabled: true }]` and `{ enabled: false }` to
`[]`. OAuth bundles are stored per account under
`account.keyRef ?? gmailAccountRefFor(profileId, account.id)`:
`gmailAccountRefFor` maps `"default"` to `connect-<pid>-gmail` (legacy secret
keeps working in place) and other ids to `connect-<pid>-gmail-<accountId>`.
`gmail_oauth_login`, `gmail_cli`, `gmail_cli_status` and `gmail_disconnect` all
take that account's `reference`; Rust's per-reference login registry keys
concurrent logins by `reference`, so different slots can sign in independently
while one slot refuses overlapping logins.

`email` is the authenticated Gmail address, never typed as a credential.
`gmail_cli_status` runs after its `list_labels` check and also GETs
`https://gmail.googleapis.com/gmail/v1/users/me/profile` with the bearer access
token (15 s timeout, no redirects) — `users.getProfile` accepts the existing
`gmail.readonly` scope, so learning the address adds **no OAuth scope**.
`parse_profile_email` requires `emailAddress` with `@`, no whitespace/control
characters and ≤320 chars. A profile fetch failure leaves `connected = true`
and `email: null`. `GmailCliStatus` carries `email: string | null`; Connect and
Gmail Edit backfill non-secret `account.email` into prefs when it differs
(never touching `enabled`), so Connect rows and Gmail Edit show the real
address immediately and remember it across restarts. Connect rows show
`email || name` (no Default pill), custom `name` as secondary text, and never
overwrite `enabled` from probe results.

The single `gmail` tool mounts while `gmail` is in `enabledConnectors` (at least
one `enabled` account and agent `connectors.gmail` true).
`gmailTool(accounts)` receives enabled accounts in Connect order; every
enabled account is simultaneously readable and there is no default account.
`GmailArgs.account` (optional `string | string[]`) resolves through
`selectTargetAccounts` by case-insensitive `email`, then `id`, then `name`:
omitted, blank or `"all"` targets all enabled accounts, and an array or
comma-separated string scopes the same filter to that subset. With >1 enabled
account the description appends a roster (`id`, `email`, `label`, no default
marker) and warns that `threadId`/`messageId`/`draftId`/`pageToken` values
belong to one mailbox only. `execute` strips `account` and calls `gmail_cli`
(`GmailCliInput` denies unknown fields) per target `reference` in parallel:
one target returns `{ data, account: { id, label, email? } }` (errors `{ error,
account }`). Multi-target `search_threads`, `list_labels`, `list_drafts` and
`list_filters` apply the same query/filter on all selected mailboxes at once
and return `{ accounts: [{ account: { id, label, email? }, data?, error? }] }`
grouped per mailbox so IDs and pageTokens stay with their owning account;
partial per-account errors never hide successful accounts. Multi-target ID
actions (`get_thread`, `get_message`, `get_draft`) check all selected
mailboxes and return the single matching account's `{ data, account }` (or
`accounts` on multiple matches), returning one aggregated `{ error }` only
when no selected account has that id. The Connect Gmail list uses the same dnd-kit sortable rows, `EnabledSwitch`,
Edit and Remove (`AlertDialog`, `gmail_disconnect` then YAML removal) and
`CliStatusRow` footer as Mail; `Add Account` appends a disabled entry and opens
the `gmail-edit` child page (`gmail-edit-section.tsx`). That page stacks:
legend with Gmail icon + `InputGroup` nickname field (`Name` `InputGroupText`
prefix, placeholder example `connect.gmail.namePlaceholder`, never the email);
`Account` row with right-aligned status (`Connected as …` or email) +
`ReadOnlyPill` + `outline` `Disconnect`; a `Credentials` row holding side-by-side
`outline` `Create OAuth Client` and primary `Choose OAuth Client JSON…` buttons
with `GiftCredentialMenu` at the end (or `Connecting…` + `outline` `Cancel` while
busy, cancelling on unmount for the active reference); and `CliStatusRow`.

### Gmail tool surface (all 7 official read-only tools)

`gwscli` wraps Google's official Gmail MCP tools and reports `readOnlyHint` via
`gwscli commands`. All 7 read-only tools are exposed through the single model
tool `gmail` (`action` enum), matching `github`/`media` project convention and
requiring **no extra OAuth scope** beyond the three existing readonly scopes
(verified per command via `gwscli auth login "gmail <cmd>" --print-scope-only`):

| `action`         | gwscli command and mapped flags                                                                                                                                                                                                                                                                                                                 | Required scope (verified) |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `search_threads` | `gmail search_threads` + optional `--query=…` (≤1000 bytes, NUL-free), `--pageSize=`, optional `--pageToken=…`, `--view=` from `threadView` (`minimal` default → `THREAD_VIEW_MINIMAL`, `metadata` → `THREAD_VIEW_METADATA_ONLY`, `summary` → `THREAD_VIEW_SUMMARY`, `ids` → `THREAD_VIEW_IDS_ONLY`), `--includeTrash` when `includeTrash:true` | `gmail.messages.readonly` |
| `get_thread`     | `gmail get_thread --threadId=… --messageFormat=` from `format` (`plain` default → `PLAIN_TEXT`, `minimal` → `MINIMAL`, `full` → `FULL_CONTENT`)                                                                                                                                                                                                 | `gmail.messages.readonly` |
| `get_message`    | `gmail get_message --messageId=… --messageFormat=` (`PLAIN_TEXT` default, `full` → `FULL_CONTENT`; `minimal` falls back to `PLAIN_TEXT`)                                                                                                                                                                                                        | `gmail.messages.readonly` |
| `list_labels`    | `gmail list_labels`                                                                                                                                                                                                                                                                                                                             | `gmail.labels.readonly`   |
| `list_drafts`    | `gmail list_drafts` + optional `--query=…`, `--pageSize=`, `--pageToken=` and `--view=DRAFT_VIEW_FULL` when `draftView:"full"` (default omits view = metadata)                                                                                                                                                                                  | `gmail.readonly`          |
| `get_draft`      | `gmail get_draft --draftId=… --messageFormat=` (`PLAIN_TEXT` default, `full` → `FULL_CONTENT`)                                                                                                                                                                                                                                                  | `gmail.readonly`          |
| `list_filters`   | `gmail list_filters`                                                                                                                                                                                                                                                                                                                            | `gmail.readonly`          |

All flags use `--key=value` single arguments so values starting with `-`
cannot inject flags. IDs must be non-empty ASCII letters/digits/`-`/`_` up to
256 characters (`threadId`, `messageId` or `draftId` required only on their
matching get action). Unknown object keys are still refused
(`deny_unknown_fields`) and non-readonly `action` names cannot deserialize.
**Optional fields irrelevant to an action are ignored, not errors**, and
`pageSize` is forgiving: omitted, `0` or negative values become 20 and values
above 50 clamp to 50 (`Option<i64>` in Rust so negative JSON integers never
fail deserialization). `RAW` format is never constructed. Attachment bytes
are not returned by official Gmail MCP tools; messages carry `attachments`
metadata (`filename`, `mimeType`, `partId`) and `viewUrl` links.

### Structured results and size compaction

`gmail_cli` returns `serde_json::Value` over IPC and the TS `execute` resolves
`{ data }` (errors return `{ error }`), so the model receives structured JSON
instead of a JSON-encoded string inside a string. gwscli's MCP envelope
(`content[].text`, `isError`) is unwrapped in Rust (`isError: true` → `Err`
with the inner text). Empty text becomes `{}` (zero matches).

The 32 KB `GMAIL_OUTPUT_LIMIT` never slices JSON mid-string. If compact JSON
exceeds the limit, `compact_gmail_value` first caps `plaintextBody`/`htmlBody`
strings at 6,000 chars with a `… [truncated]` suffix, then picks the first
non-empty known array (`threads`, `messages`, `drafts`, `labels`, `filters`)
or largest array field and binary-searches the largest item prefix that fits
the limit, keeping sibling fields (`nextPageToken`, `messageCount`, etc.) and
setting `"truncated": true`. Only pathological non-fitting objects fall back
to a truncated string value.

### Rich Gmail cards

`src/app/gmail-tool.tsx` renders typed Luma `Item` cards via `ToolCard`
(`src/app/gmail-card-data.ts` holds pure, unit-tested view-model parsers):

- `search_threads` rows read `subject`/`sender`/`snippet` from the latest
  message inside `threads[].messages` (official `Thread` top level carries
  only `id`, `messageCount`, `messages`, `viewUrl`; sender display names come
  from `addressDisplayNames` matched to `sender`). Rows show `Unread` badges,
  paperclip icon, message count and short `YYYY-MM-DD HH:mm` date; status line
  shows `"N threads"` and the fold stays closed by default.
- `get_thread`/`get_message`/`get_draft` auto-open when results arrive and
  render plain-text bodies in flat scrollable text (`whitespace-pre-wrap`,
  never raw HTML), `From`/`To` lines, attachment filename chips and per-item
  actions.
- `list_labels` renders compact label chips with unread counts in
  parentheses; `list_filters` renders `criteria` and `action` summaries.
- **Account badge and multi-account links**: `GmailToolUI` renders a stack of
  per-account `GmailResultCard`s when `result.accounts` is present (each entry
  independent, so one account's error card never blocks the others) or one
  card otherwise; each card passes its own `account.email` to
  `parseGmailCardModel(action, input, accountEmail)` and leads `detail` with
  `account.label` (`MailToolUI` likewise stacks per-account `CliToolCard`s for
  `result.accounts`). When `accountEmail` is a
  valid address and the item has a strict ASCII id, `gmailViewUrl` builds
  `https://mail.google.com/mail/?authuser=<encoded email>#all/<id>`; with a
  trusted `mail.google.com` URL but no valid id it strips any `/mail/u/<n>/`
  prefix and sets `authuser` query param. Without a known `accountEmail` it
  keeps the legacy URL or `u/0` fallback. Google's `u/0` links otherwise open
  whichever account is first in the browser, not the account that was read.
- **Link trust boundary**: `Open in Gmail` buttons call `openExternal` only
  for URLs whose origin is exactly `https://mail.google.com`, otherwise
  construct fallback links only from a strict ASCII thread/message id
  (`gmail-card-data.ts`); email data cannot inject phishing buttons or foreign
  origins.
- Legacy stored `{ output: string }` tool results are parsed through the same
  pipeline (JSON strings become rich cards; non-JSON strings render `<pre>`).

`gmail_cli_status` checks binary/version, refreshes an access token and calls
`gmail list_labels` (20 s); invalid credentials mark `connected = false` for
that account ref. The probe never rewrites `account.enabled` (user-owned
switch). `gmail_disconnect` clears the in-memory token cache entry for that
`reference` and removes that local secret through `remove_secret`. It
deliberately does **not** revoke at Google (because Credential Gift can copy
the same refresh token to another Profile that must keep working), matching
GitHub Disconnect semantics.

## Media

The `media` tool inspects and collects image media; one agent switch, on by
default, mounts it. Actions: `view` returns a source image to the model as a
multimodal tool result plus its dimensions/format/bytes; `fetch` downloads
an http(s) URL through `fetchModelResource` (native SSRF policy and 10 MB
streaming cap, never buffered before the limit) into
`workspace/.katcpt/collected/` under a stable URL-hash name, so a repeat
fetch overwrites instead of piling copies; `svg_png` rasterizes an SVG
source to PNG under `.katcpt/media/`; `info` reports dimensions, format and
bytes; `resize` scales to a maximum side (default 2048, capped 4096, never
upscaling) and saves a PNG beside it; `pin` / `unpin` mark an
`attachment:<id>` as kept or dropped from cross-checkpoint retention. Sources
are `attachment:<id>` (resolved against the session's stored attachments) or
a workspace path; traversal is rejected before Rust sees it.

Pinning is the model's decision, not a tile button: `pin` writes the
attachment id into the session's `custom.pinnedAttachments`
(`src/app/pinned-attachments.ts`) so pre-checkpoint pinned attachments are
carried inside the checkpoint block across compaction; `unpin` removes that
carry-over (the attachment still replays normally on its own post-checkpoint
message). A one-shot `omitHistory` send carries only its current user turn and
ignores pinned carry-over for that run only.

Image parts in tool results ride only while the model reads images (the
catalog's attachment capability plus image input); a text-only model gets
paths and metadata. SVG sources rasterize for the model copy through the
same webview pipeline as request attachments. Saved files render through
the normal workspace row and the model shows them in a reply as
`![description](/workspace/<path>)`. `view` lets the model re-inspect an
image on demand, for example after compaction summarized away its turn.

## Questions

`question` is the interactive human-in-the-loop tool (the opencode / Claude
Code pattern): the run pauses while the person answers, then resumes with the
answers. One agent switch, on by default, mounts it. The model passes
`questions`, each with a short `header`, the full `question`, 2–6 `options`
(label plus optional description) and `multiple` for more than one choice; a
free-form answer is always offered, so the description tells the model not to
add an "Other" option and to mark a recommended choice first.

`question.ts` owns a per-call promise registry keyed by tool call id: `execute`
stores a pending entry and awaits it, so the tool loop blocks until the renderer
calls `answerQuestion` (resolve) or `dismissQuestion` (reject). A run abort
rejects the pending promise too, so a Stop never leaves the run hanging on an
unanswered question. The result carries the answer arrays plus a formatted text
block (`User has answered your questions: …`) through `toolResultValue`, so live
execution and transcript replay send the model the same copy. `question-tool.tsx`
renders the form while the tool-call runs (selectable option rows, a free-form
textarea, Submit/Dismiss), a settled answer card once the result lands, and a
muted note when dismissed. Rendering keys off the tool-call's running status, not
a window-local flag, so a mirror window shows the same form; `answerQuestion` /
`dismissQuestion` resolve the local promise when this window owns the run, or
forward the answer over `katcpt:question-answer` / `-dismiss` to the window that
does. `question.test.ts` pins the pause/answer/dismiss/abort paths.

## Tool gating

`tool-registry.ts` (`TOOL_DEFINITIONS`) is the single catalogue behind both
Preferences → Agent Edit (grouped text-button grid of agent defaults under
`TOOL_GROUPS` text headers without icons) and the
Upload & Tools `Tools` submenu (nested group submenus, session overrides).
A group's switch only pauses the group via `applyToolGroupMask` at run time
(stored on `agent.disabledToolGroups` or session `custom.disabledToolGroups`),
leaving each tool's own boolean untouched so unpausing restores them.
Section-header valve switches on `Tools` and `Connectors` do the same for the
whole category via `toolsEnabled === false` (`applyToolsValve`) and
`connectorsEnabled === false` (empties `connects` in `runtime.ts`), without
touching individual `tools` / `connectors` flags; both persist in `agent.yaml`
and belong to `agentFingerprint`. New agents seed `DEFAULT_AGENT_TOOLS` (`= DEFAULT_TOOLS`) from the
safe defaults below, not from the legacy all-on set. `seed()` also writes
`DEFAULT_AGENT_TOOLS` explicitly onto fresh-install agents so the legacy
fallback for an absent `tools` block never applies to a fresh install.

| Switch        | Model tools mounted while enabled | New agent default |
| ------------- | --------------------------------- | ----------------- |
| `websearch`   | `web_search`                      | on                |
| `fetch`       | `webfetch`                        | on                |
| `python`      | `python`                          | off               |
| `git`         | `git`                             | off               |
| `filesRead`   | `read`                            | on                |
| `filesWrite`  | `read`, `write`, `edit`           | off               |
| `filesDelete` | `delete_file`                     | off               |
| `recall`      | `recall`                          | on                |
| `media`       | `media`                           | on                |
| `question`    | `question`                        | on                |

`python` and `git` are independent: each mounts only its own tool and shares
the workspace independently of the file switches. `filesWrite` ships `read`
alongside `write` and `edit` so read-before-write stays usable (`write` and
`edit` stay wrapped in `readBeforeWrite` with the file signatures). `read` is
mounted while `filesRead || filesWrite` is true. `modelToolNames` accumulates
`MODEL_TOOL_NAMES` in catalogue order and deduplicates with `Set` in
first-seen order, so prompt `{{tools}}` lists exactly the model tools mounted
by the run (`read` never appears twice when both file switches are on).

Agent defaults in `agent.yaml` (`tools`) normalize through
`normalizeAgentTools`. The format is chosen by key presence, never by
truthiness. When an own key `filesRead`, `filesWrite` or `filesDelete` exists,
normalize from `DEFAULT_TOOLS` and override with present boolean catalogue
keys. Otherwise (none of those three keys, or a missing or non-object `tools`)
start from `LEGACY_DEFAULT_TOOLS` (the old seven switches all true, boolean
old keys override), then expand `files` into `filesRead`/`filesWrite`/
`filesDelete` and `python` into both `python` and `git` because legacy `python`
also gated git.

In both formats explicit boolean new keys win over expansion, and the result
is always a complete `AgentTools` without a legacy `files` key. Existing
agents therefore keep their prior effective permissions instead of inheriting
the new safe defaults: a legacy `python: false` agent still gets neither
`python` nor `git`, and a legacy `files: false` agent gets none of the three
file switches.

Session overrides layer on top via `effectiveTools` and live in
`session.custom`. Current writes go to `custom.toolOverridesV2`; the legacy
slot is `custom.tools`. `normalizeToolOverridesV2` keeps only boolean entries
for current catalogue IDs and never expands siblings (`{ python: false }`
leaves `git` alone). `normalizeToolOverrides` reads the legacy sparse format
with legacy switch semantics: `python` expands to `python` and `git`, `files`
expands to the three file switches, explicit boolean new keys override those
expansions, and unknown or non-boolean entries drop.

`readSessionToolOverrides` returns the pending in-memory V2 bridge when one
exists; otherwise it uses `custom.toolOverridesV2` (normalized V2) whenever
that value is not `undefined` — including `{}` — and only falls back to
`custom.tools` (legacy normalization) when V2 is absent. An old session's
`custom.tools` stays readable until the menu next writes. `ComposerToolsMenu`
reads `stored` from V2 when present, else legacy. On a toggle it copies
`overrides`, drops entries equal to the current agent defaults (`defaults[id]`)
so re-based or legacy-expanded values never leave stale overrides behind,
applies the toggled value, mirrors the result via
`rememberSessionToolOverrides`, and updates thread `custom`: always delete
`nextCustom.tools`, then set `toolOverridesV2` when non-empty or delete it
when empty. The first new write therefore migrates the session's merged
non-default differences to V2 and removes the legacy slot.

The runtime sends a `tools` block only when `capabilities.toolCall` is true
and `hasEnabledTools(tools) || connects.length > 0` — `hasEnabledTools` checks
every current catalogue ID, so a leftover `files` key never counts.
Connectors stay profile connections (`prefs.connect.github.enabled` for
`github`, and at least one usable `enabled` entry in
`prefs.connect.mail.accounts` / `prefs.connect.gmail.accounts` for `mail` /
`gmail`) plus agent Connects allowances (`connectors.<id>`, default on and
normalized on for missing keys), not session tool menu entries. `enabledConnectors` and `modelToolNames` order
connector names deterministically as `github`, `mail`, `gmail` after the
catalogue tools, and runtime mounts `github`, `mail`, `gmail` tool objects
under the same per-agent gating. A one-shot `omitHistory` run also drops
`recall` for that run only (Conversation recall).

Changes to these switches change the cached prompt prefix, so the cache
starts a new prefix after a toggle; the rest of the prompt stays stable.
