# Runtime

Read when touching providers, the AI SDK adapter, prompt assembly, caching,
compaction, capabilities or attachments, slash commands or message source.

## Providers and requests

Providers are profile-level entries in `user-data.yaml`: id, display name,
request dialect, optional base-URL override, a keychain reference, an
enabled flag, and a model list with per-model toggles. The secret lives in
the encrypted secrets store unlocked by the keychain master key
([architecture.md](architecture.md)), never in the YAML or a transcript; the
preferences key field shows only a masked prefix and the last two characters,
never the full key.

The catalog is app state, not user data: fetched from models.dev's open API,
cached beside the sessions directory, with a hand-curated seed in
`defaults.ts` as the offline fallback. Authentication is API keys only — no
OAuth or account linking. Provider model-list requests (`fetchProviderModels`)
use `provider-endpoints.ts`, the same versioned base-URL normalization as
`modelFor`: custom `baseUrl` is already a version root, so `/models` is
appended once (no `/v1/v1`). Google uses the configured `baseUrl` (never
silently sends a custom endpoint's key to Google) with `x-goog-api-key` in a
header rather than the query string.

Requests run through Vercel AI SDK provider packages in the webview, HTTP
via Tauri's HTTP plugin so CORS never applies, wired into assistant-ui's AI
SDK runtime. Most providers ride the openai-compatible package with a base
URL; only the big native dialects (OpenAI, Anthropic, Google, Azure,
Bedrock) get their own packages. Model resolution (`modelFor`,
`resolveModel`, `ModelRunConfig`) lives in `model-run.ts` and resolves the
provider, model and key the same way for a chat run and a background
summary; only a chat run remembers the model on the session and on the agent
(`rememberAgentModel`, written only when the choice changes). Each session
reopens on the model it last ran, Demo included; a new session starts on the
agent's default, or — with no default — on the model the agent last ran
(`lastModel`), then the first available model. `runtime.ts` is the chat adapter
and re-exports the public
API of `session-title.ts` and `compact.ts` plus the `ModelRunConfig` type;
`webfetch.ts`, `web-search.ts` and the rest of `model-run.ts` stay private
imports.

Token deltas are coalesced in `runtime.ts` before each yield to assistant-ui, so
long streams do not trigger a Markdown parse and mirror update for every provider
chunk. Tool/status events flush immediately, and abort, error and normal
completion paths flush buffered text; coalescing changes render cadence, never
transcript content.

`modelFor` (`model-run.ts`) is async: each provider dialect's SDK module is
loaded with `import()` on demand rather than bundled into the first load.

Effort rides in each dialect's own provider options and is dropped when the
catalog does not list the picked level. `none` is the exception: it is an
explicit no-reasoning choice, mapped per dialect instead of omitted. OpenAI
and Azure send `reasoningEffort: "none"`, Anthropic sends
`thinking: { type: "disabled" }`, Google sends
`thinkingConfig: { thinkingBudget: 0 }`, and OpenAI-compatible providers
send `reasoningEffort` under their camelCased provider key; the official
DeepSeek endpoint sends `thinking: { type: "disabled" }` the same way
OpenCode does. Native OpenAI providers also route the cache by
`promptCacheKey` set to the thread id, merged into the same options bag as
the effort choice.

Connection outage handling never replays an ambiguous model POST. HTTP
retries belong to AI SDK `streamText` alone (`maxRetries: 2`, honoring
Retry-After). `resilientFetch` (`model-run.ts`) only bridges offline waits:
connectivity probes on the shared `connection.ts` loop are side-effect-free
`HEAD` requests to the request origin, never the caller's method/body, and a
probe `Response` is never returned as the business response. GET/HEAD can
retry up to three quick transport attempts with abort-aware backoff; a POST
that was sent while online and fails in transport rejects immediately. Only
when offline before the first send does a request wait for HEAD connectivity
and then send once. Probes carry a ten-second deadline, at most forty rounds,
and abort rejects at once. A non-2xx response passes through untouched, so a
provider 429 reaches the HTTP retry owner rather than the connection loop.

`chatModel.run` resumes at most three times only for a pure transport drop
(`isTransportDropError` in `run-errors.ts`, no HTTP status evidence) that
occurs before any text, reasoning, or tool activity in the current attempt.
Once output or a tool call has appeared, `resetAttempt` is never called for a
drop: buffered partial content is flushed and the error fails explicitly, so
side effects and delivered text are not replayed/discarded. Content-filter
continuation likewise requires no tool call in that attempt; when allowed it
restarts once with the provider's reason as a `Provider notice:` user note and
a later pure pre-output resume keeps that note. An abort never resumes.

A model SSE socket can also stop sending bytes without closing or erroring
(`plugin-http` `fetch_read_body` then waits forever; `streamText` has no
default idle limit). `streamText` therefore gets `timeout: { firstChunkMs:
120_000, chunkMs: 60_000 }`: `chunkMs` covers text, reasoning and tool-input
deltas and is cleared at model-step end, so long tool executions are never
timed out. Only AI SDK's internal signal fires on these limits; KatCPT's
`runAbort.signal` stays false for them and true for user Stop / Run now
interrupts. Timeout outcomes surface as `TimeoutError`, a provider `abort`
part, or plugin-http's `Request cancelled` surface and are detected by
`isStreamStallError` only when `!abortSignal.aborted` (`part.type === "abort"`
with `abortSignal.aborted` returns immediately). Before output/tool in the
attempt they resume like a pure transport drop; once output exists (or the
resume budget is spent) buffered `contentPending` is flushed and the run
throws `${provider.name}: ${i18n.t("runtime.streamStalled")}`, so the partial
reply settles as `incomplete` and persists, and `finally` releases the native
session lease and `run-control` registration rather than holding them forever.

Web search and page reads ride the same fetch: Exa's MCP transport (keyless
and custom), the keyed REST adapters through `requestJson`, and webfetch's
direct read all use `resilientFetch`, so an offline wait applies to them too.
Exa's 429 cooldown is unchanged — the quota answer arrives as a response or
an SDK error code, not a transport failure. The composer banner
(`connection-banner.tsx`) shows the offline wait and the retry backoff above
the input.

## Persona and history

The window's agent persona leads every run. The persona carries a free-form
addition (`systemPromptExtra`, stored in `system-extra.txt`);
`joinSystemPrompt` from `prompt-template.ts` joins persona plus addition with
a blank line between when both are present, placeholders then resolve and the
SDK takes the trimmed result as `instructions`, never as a system message
inside the history. Reset restores only the persona, never the addition.
Markdown is plain text to the model, so it rides as-is. A reminder is attached
only when the agent's `reminder` is set and non-empty after trimming: it is
appended to every real non-command, non-checkpoint user message — deterministic
per message so later turns never move it off an older user message and rewrite
it — and never falls back to a default block. `reminders.txt` stores the whole block, tags included; the app
does not add them. Reset in Agent Edit's Reminder section writes
`DEFAULT_REMINDER`, whose `{{name}}` and `{{today}}` resolve per run.

`reminders.txt` sits beside the persona, and both use literal left/right
placeholder symbols (`PromptDelimiters`, default `{{` and `}}`; `agent.yaml`
stores non-default `delimiters` only). Symbols obey `isValidDelimiters`:
1–16 characters, no NUL, no line breaks; equal open/close symbols (`%`/`%`)
are valid. `resolveDelimitedSegments` scans with `indexOf`, never compiles
user text as regex and substitutes only names matching `NAME_TOKEN` present
in the built-in variables, in one pass so values are never expanded again.
Unknown names stay literal and are reported in `unknown`. `resolveAgentPrompts`
is synchronous and reads only `buildVariables(context)`: `name`, `agentId`,
`sessionId` (when present), `today` (local calendar date, Intl `sv-SE`), `now`
(ISO timestamp), `language`, `tools` (model-facing names of the enabled tools,
comma-joined), `connects` (enabled connectors) and `model` (run model's catalog
display name, its id when unknown). Tool and connector lists are settled
before prompts resolve. Values inserted into the reminder are XML-escaped;
persona values are not.

`agent.yaml` records `reminderTagged: true` once a reminder is stored. At
load in `agent-docs.ts` (never in generic `normalize`), an untagged
`reminders.txt` equal to the legacy auto-written default (`LEGACY_DEFAULT_REMINDER`
or current `DEFAULT_REMINDER`) becomes unset and its file is removed by
`syncAgentFolders`; tagged reminders, including a user's explicit
`DEFAULT_REMINDER`, survive. Untagged custom inner-only text is wrapped once
in `<system-reminder>` and marked. Legacy `template.pattern` in `agent.yaml`
or inline YAML converts via `tryConvertLegacyDelimiters` when it is literal
prefix/suffix around one capture group; an unconvertible pattern becomes
inert `legacyPattern` (shown inside Agent Edit's collapsed Preview panel) and is never compiled.
`variables.ts` and `Agent.variables` are likewise an inert archive: preserved
on disk (never removed except when `variables` itself is cleared), copied for
inline agents and backups, and shown read-only with Copy Script at the bottom
of Agent Edit. Runtime never reads or executes them.

A fresh install seeds only Kat with the default persona (`DEFAULT_PERSONA`,
the text of `src/app/default-persona.md` inlined via Vite `?raw`); the Persona
reset restores it. Scholar and Coder are creation templates in Agent settings
(`AGENT_TEMPLATES` in `defaults.ts`), each with its own model-facing prompt and
tool set (Scholar adds `python` for calculations; Coder enables `python`,
`git` and `filesWrite`, leaving `filesDelete` off). Agent Edit section order is
Agent (avatar/name/id, avatar inputs, single Model row) → System Prompt (with
labeled Additional prompt) → Reminder → Placeholders → Tools → Connectors →
archived script. Placeholders has one `Symbol` row with side-by-side left/right
inputs (`aria-label` Left Symbol / Right Symbol; visible labels only on the row)
and one closed-by-default `Preview` collapsible (`PreviewCollapsible` around a
single `PreviewBlock`) holding the built-in variable table, optional
`legacyPattern` text and System/Reminder runs underlined on substituted runs;
the preview derives synchronously with `useMemo` over `resolveAgentPrompts`
from the agent's configuration; session tool overrides and the picker's model
only apply on a real run.

Dynamic values are the person's choice: `today` changes once a day, `now`
changes every run, `tools`/`connects`/`model` change with the configuration,
and a changing value in the system prompt or the reminder invalidates the
prompt cache from that point.

`model-history.ts` owns the model-history mapping (`toModelMessages`,
`runModelHistory`, `messagesSinceCompaction`, `currentUserTurn`,
`checkpointBlock`, `quoteModelBlock`, `withCacheBreakpoint`; `runtime.ts`
re-exports the pure helpers). Conversion is **intrinsic per message**: a
message's `ModelMessage` depends only on its own content/metadata (plus
session reminder/pin settings), never on its position among newer turns, so
appending turns never rewrites an older message's bytes. A user message with
valid `metadata.custom.quote` (assistant-ui's `QuoteInfo`; non-blank string
`text` shape-checked before use) leads with a `quoteModelBlock` text part:
a `<quoted-context>` frame whose body is `escapeUserText`d and prefixed `> `
on every line (quoted text cannot close the tag or pass as user instructions),
placed before message body text and attachments. System messages and command messages drop (`instructions`
carries the persona); unsettled tool calls are skipped. Stored `reasoning`
parts are never replayed — current-turn reasoning lives inside the live
`streamText` tool loop, and stored parts carry no Anthropic signature anyway.

Assistant parts are split back into tool-loop step messages by part order
alone: text appearing after settled tool calls starts the next assistant
step (`assistant(tool_use) → tool(tool_result) → assistant(text)`). That
matches live step boundaries on the wire, avoids Anthropic's
`moveToolUseBlocksToEnd` reordering post-tool text before `tool_use`, and
keeps `tool_result` from merging with the next user turn's blocks. Text tool
results larger than `MAX_REPLAYED_TOOL_RESULT_TEXT_CHARS` (16,000 text chars,
counting text only so base64 images never fold) replay as a deterministic
placeholder naming `toolCallId` and pointing to
`recall(action="read", toolCallId=...)`; smaller results and multimodal/image
results replay in full. Live tool `execute` always returns full results on
its own run; `toModelOutput` shares `toolResultValue` (`tool-output.ts`) so
live and replayed tool-result shapes match. Every attachment on a
post-checkpoint user message replays inline on its own message (no moving
newest-two window). Pinning via `media` `pin`/`unpin` (`custom.pinnedAttachments`)
additionally carries pre-checkpoint pinned attachments inside the checkpoint's
own user block (`runModelHistory`), so pinned references survive compaction
until unpinned; unpinned pre-checkpoint content is represented by the summary.
Tool image parts become SDK `file` parts inside `content` tool outputs, and
openai-compatible providers receive them as `image_url` multipart arrays
(`supportsMultiPartToolContent`). A checkpoint is wrapped in
`<conversation-checkpoint><summary>…</summary></conversation-checkpoint>`
only at the model boundary; the full transcript stays visible.

Omitting earlier turns is a single-send choice from the composer send menu
(right-click or adjacent chevron → **Send without Earlier Turns**), never a
session mode. The menu writes `runConfig.custom.omitHistory: true` through
assistant-ui's official composer `setRunConfig` + `send` snapshot, then restores
the previous runConfig synchronously, so later or concurrently queued messages
are unaffected. Only that run sends the current real user turn (earlier turns,
pinned attachments and checkpoints omitted; `recall` is not offered for that run).
Transcripts and session metadata still save normally and `/compact` stays
available; there is no persistent `noMemory` flag (legacy sidecar values are
cleared on index load and never read by runtime or commands). Persona and other
tools apply normally, and auto-compaction is unaffected.

User text is escaped at that boundary: `user-text.ts` turns `&`, `<` and `>`
into entities and replaces control characters XML cannot carry. A typed
`</system-reminder>` or checkpoint tag therefore stays literal and cannot
close a frame; stored messages, the UI and Copy keep the original text.
Attachment content is not escaped because it is already data or the
adapter's file text. The compaction transcript, its summary, extra
instructions and the title transcript use the same helper where user text
enters a framed prompt.

## Prompt caching

A cache hit needs a byte-stable prompt prefix, so the tool block only
changes when the person changes a switch: `web_search`, `webfetch`,
`python`, `git`, `read`, `write`, `edit`, `delete_file` and `media` appear
when the agent enables them and the session's overrides do not turn them
off, while profile-level connectors (`github`, `mail`, `gmail`) appear only
while each one is on and the agent's connectors block allows it. Every description and schema stays
untouched independent of message content. The Python, git and file tools
capture the current agent and session in their `execute` closure, never in
the schema, so opening another conversation does not invalidate the prefix.
Models without tool calling get no tool block at all, and a run with every
switch off and no connector sends none either.

The composer's Upload & Tools menu keeps the same 10-tool catalogue as
Preferences inside a `Tools` submenu (`composer-tools-menu.tsx`) of per-group
submenus (`TOOL_GROUPS`) with enabled/total counts and a group-wide `All`
toggle; a sibling `Connectors` submenu lists GitHub/Mail/Gmail sparse session
overrides stored in `custom.connectorOverrides` and merged over
`agent.connectors` via `effectiveAgentConnectors` (profile Connect settings
and the agent's Connectors valve still gate availability). Agent Edit renders
grouped button defaults with a group Switch and section valves. Session
overrides are sparse in `custom.toolOverridesV2` (legacy
`custom.tools` is still read until the next write); the runtime merges them
over the agent defaults for later runs, so a choice in one conversation never
changes another. `modelFor` (`model-run.ts`) is async and dynamically imports
only the picked dialect's SDK chunk (`@ai-sdk/anthropic`, `@ai-sdk/amazon-bedrock`,
etc. are not in the initial bundle).

Anthropic caches nothing implicitly, so that dialect gets two ephemeral cache
breakpoints at the default five-minute TTL: one on the system `instructions`
block and one on the last message's last content block. Because tool-loop
steps append assistant/tool messages inside `streamText`, breakpoints are also
applied in `prepareStep` on every step: `withCacheBreakpoint` strips earlier
`anthropic.cacheControl` markers first so exactly one moving tail breakpoint
sits on each step's current last message (otherwise step 2+ would leave the
breakpoint stuck on the initial user turn and never write cache at the final
`tool_result` boundary). Together with intrinsic per-message history, each
step's wire `messages` extend the previous request's `messages` byte-for-byte
after stripping `cache_control` markers; `model-history.test.ts` asserts that
exact prefix relation on real `@ai-sdk/anthropic` wire bodies across a live
tool loop and three simulated turns.

## Tool loop

The `streamText` loop feeds each tool result back until the model answers. A
40-step ceiling bounds a model that keeps calling tools; when the ceiling is
reached, the adapter appends a visible line to the reply instead of ending
with no text and no error. The web search tool's `limit` is model-controlled
(1–40); search transport and cursor details live in [tools.md](tools.md).

## Compaction

`compact.ts` owns the summary prompts, chunking and checkpoint predicates;
the run-completion trigger in `runtime.ts` owns the automatic path.
`/compact` asks the session's current model for a structured continuation
checkpoint of the conversation before the command, then appends one
checkpoint user message at that position. The summarizer follows OpenCode's
shape: the transcript is wrapped in `<conversation>` tags, or the reduced
chunk notes in `<conversation-fragments>`, the instruction and template come
after it, and the reply must use the sections Objective, Requirements,
Decisions, Work State, Next Move, Relevant Files and Important Context. A
reply that skips the template gets one nudge and then fails, so a chat reply
is never stored as a summary. Background summary calls disable reasoning
per provider dialect and cap output at 8,192 tokens; reasoning in the
transcript is clipped to 1,000 characters (the full thought stays stored).

With an existing checkpoint, only the messages after it are new, and the
prompt asks for an updated checkpoint instead of re-summarizing the raw
history. Running compact with nothing new and no arguments is a no-op,
unless the newest checkpoint is not a template summary, in which case the
command rebuilds it from the visible transcript. The checkpoint keeps the
summary as data (`metadata.custom.compacted` and `metadata.custom.summary`)
and its content is the summary alone. `messagesSinceCompaction` starts the
model history at the newest checkpoint, so older turns exist in the UI but
only the summary plus later turns reaches the model.

After a turn settles, the app reads the input tokens from that run's last
model step — not the summed usage of every tool step, which resends the
growing prompt once per step and can overstate the context many times over.
When the last step crosses the working budget — 75% of the catalog's
context window, floored at 32k and capped at 120k — the same compaction
path runs automatically, so a model with a huge advertised window still
compacts before the prompt gets slow or expensive. Unknown models, and
providers that do not report usage, fall back to a CJK-aware estimate
(`token-budget.ts`). The trigger fires at chat-run completion in
`runtime.ts` for any session, displayed or background (the live thread when
main, the stored transcript otherwise), deduped per last assistant message
id. Preferences → General has the "Auto Compact" switch; the manual
command's indicator, Stop control and failure receipt are reused. One-shot
omit-history sends do not disable `/compact` or auto-compaction.

A transcript longer than 40,000 characters is reduced in order before the
template pass: chunks are summarized in parallel (concurrency 3) with their
notes kept in order, and the final call merges those notes with the previous
checkpoint. The beginning of a conversation is never clipped away in favor
of the tail.

Command runs live in the per-session registry (`command-runs.ts`), one
active command per session, independent of the displayed thread. Compaction
refuses while a chat run is active in that session. A detached compaction
reads the stored transcript, and on completion lands the checkpoint at the
current repository head only when the captured head is still an ancestor of
it; a branch switch fails with the "conversation changed" receipt instead.
Switching sessions does not abort a compaction: it keeps running, the
sidebar item shows its working indicator, and switching back shows the
running row and Stop again. While it runs, the composer shows the official
`ThinkingIndicator` with the label "Compacting conversation…" and a live
elapsed badge, and the send control becomes a Stop button. Stopping aborts
the summary and keeps the command chip and draft for a retry; a running
model turn uses the same stop control.

## Recall

The `recall` tool recovers only content the model can no longer see plus
original tool results by `toolCallId`; its scope, actions, matching and
limits live in [tools.md](tools.md). A one-shot `omitHistory` run does not
offer `recall` for that run only.

## Model capabilities and attachments

The catalog's `toolCall`, `attachment` and input modalities decide what a
run sends and what the composer offers: tools only where the model calls
them, effort only at the levels it lists, and images only where the model
reads them. Text files are a text part after the adapter reads them, so
every chat model can take them; the broad `text/*` plus extension list in
`model-capabilities.ts` keeps code and config files from being rejected by
an empty OS MIME type. `modelCapabilities` in `model-catalog.ts` answers for
one model, while `model-capabilities.ts` holds the picker's current
selection so the attachment adapter and `ComposerAddAttachment` can read it
outside React. Unknown providers and models (custom endpoints, Demo, and
caches written before modalities were mapped) stay permissive.

Dropped and picked files reach the composer through assistant-ui's dropzone
and file input; `tauri.conf.json` keeps `dragDropEnabled` off so Tauri's
native handler does not consume OS file drops before HTML5 sees them. The
adapter in `attachments.ts` hands image and text files to the official
adapters, guessing an image's MIME type from its name when the OS leaves
the File without one, and the accept list carries extensions alongside the
MIME types for the same reason. Before delegating to those adapters (which
read whole files into DataURLs/strings), `attachments.ts` enforces an 8 MB
image limit and a 4 MB text limit from `File.size`; oversize files reject with
a localized size error. SVG stays an image attachment for preview
and raw references; only the request copy is rasterized to PNG in
`svg-image.ts`, because the major model APIs do not accept `image/svg+xml`
as image input. A text-only model gets the SVG source as text instead. A
transcript never stores the File handle: JSON turns it into `{}`, which
reads back as a truthy non-Blob and makes the preview call `createObjectURL`
on it, so `user-data.ts` strips the handle on write and on read while the
attachment's content keeps the data URL.

## Message source editing

A normal user edit is plain text plus the message's quote, its attachments and
its single command. `edit-user-message.tsx` owns that composer; the quote renders
as a dismissible `ComposerQuoteChip` on the edit composer scope (and new quotes
from selection/context-menu `Quote` route into that edit composer via
`quote-target.ts` `writeQuote` while the edit is open, then save into
`metadata.custom.quote` — or are deleted when dismissed), attachments and
images render as their normal tiles with replace and remove actions, the
command is one chip with replace and remove, and `ComposerAddAttachment`
adds either kind. The command becomes a `{ type: "data", name: "command" }`
part again on send. Assistant messages and the compacted card keep the raw
source editor, and a user message reaches it through More → Edit as raw XML.

The raw source shows markdown text and every other content part as a
`<katcpt:type>` element (`tool-call`, `reasoning`, `image`, `file`, `data`,
`source`, `audio`, `generative-ui`). `json-markup.ts` is the universal
codec: object keys become child tags, arrays become `<item>` children,
strings stay text with real newlines, and `t="n" | "b" | "z" | "a" | "o"`
marks numbers, booleans, null and empty containers. Unusual keys use
`<entry name="…">`; `argsText` is derived and hidden. A structural tag is
only recognized at the start of a line outside a fenced code block, and a
literal one in markdown is escaped with a leading backslash. `DOMParser`
parses each block as XML, so entities, whitespace and malformed markup are
reported by a real parser; `DOCTYPE` and `ENTITY` declarations are rejected.

Attachments appear in raw source as `<katcpt:attachment>` references with
`id`, `type`, `name` and `contentType`, never as payloads. Parsing resolves
each id against the message's stored attachments; an unknown or duplicate
id is an error, and an unreferenced attachment is removed. Raw source is
therefore not portable: copying a reference to another message leaves it
dangling.

The optional `<katcpt:meta>` block carries `metadata.custom` (the compaction
marker today). A checkpoint's `summary` is derived from its text, so the
card and the model boundary never disagree. Compaction cards get the same
Edit action as other messages; their composer offers Save only, because an
Update would try to send the summary as a new user turn. Both editors keep
the upstream textarea but bypass its send path, because that path can only
carry a single text part. Save forks and re-appends the old reply and
everything after it with `startRun: false`; Update (user messages only)
starts a run. An assistant edit has no reply to regenerate, so its composer
offers Cancel and Save only.

## Slash commands

The commands menu uses the assistant-ui composer slash commands element.
`src/app/commands.tsx` composes the pieces that live beside it:
`command-list.ts` (the catalogue), `use-slash-menu.tsx` (the composer draft
and `useSlashMatches` filtering), `command-run.tsx` (the running row and
receipt) and `command-execution.ts` (the shared run-slot helpers and the
execute path). The menu renders the element's `ComposerMenu` and
`ComposerCommandItem` directly. The row is icon, `/name` and the ⇥ hint on
the highlighted item; commands carry no description. A `/` token is detected
at the caret anywhere at a word boundary. Click, Tab and Enter attach the
chosen command as a composer chip and remove its `/token`; the remaining
draft is that command's arguments. Send or Enter with a chip clears the
composer, appends the command as a real user turn — a `data` part named
`command` plus the remaining draft as the text part — and runs it with the
draft as args; Escape dismisses the menu and leaves the slash text alone.
The turn stays visible as an attachment-style command chip above its
message body, is editable, and is not model input: `toModelMessages`,
summaries and title generation skip it. Update on a sent command is a
resend: it forks to before the command turn and runs the command again, so
the old command and whatever it produced leave the active branch. The
running command and its stop or receipt render after the messages, not in
the composer, and follow their session across switches. A plain send while
a command runs queues in the registry (text plus settled attachments) and
flushes when the run settles or stops, or when that session is displayed
again.

Only `/compact` executes today: `isRunnableCommand` in
`command-execution.ts` hard-returns for any other name, in both the execute
and submit paths. Adding a command therefore takes an entry in
`command-list.ts` plus handling in the execute/submit paths, not one entry
in `commands.tsx`. `src/app/command-message.ts` owns the part and the
filters.

## Background helpers

The Namer (`session-title.ts`) writes session titles from the transcript;
automatic naming and the sidebar's Regenerate Title share it, and the first
user message is the fallback. Regenerate Title works on demand, including on a
session that is not open, and still works while automatic naming is off.
Background calls run with no tools and no persona: the caller owns the
prompt and the output. Compaction (`summarizeText` in `compact.ts`) uses the
session's chosen model; the Namer uses its own configured service model
(`prefs.services.namer.model`), independent of the chat model.
