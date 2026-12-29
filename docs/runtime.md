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

Web search and page reads ride the same fetch: Exa's MCP transport (keyless
and custom), the keyed REST adapters through `requestJson`, and webfetch's
direct read all use `resilientFetch`, so an offline wait applies to them too.
Exa's 429 cooldown is unchanged — the quota answer arrives as a response or
an SDK error code, not a transport failure. The composer banner
(`connection-banner.tsx`) shows the offline wait and the retry backoff above
the input.

## Persona and history

The window's agent persona leads every run. The persona carries a free-form
addition (`systemPromptExtra`, stored in `system-extra.txt`); the run sends
`joinSystemPrompt` from `prompt-template.ts` — persona plus addition with a
blank line between when both are present — and Reset restores only the
persona, never the addition. The SDK takes the joined text as
`instructions`, never as a system message inside the history. Markdown is
plain text to the model, so it rides as-is. When the joined text is non-empty
and the agent has not turned its reminder off, the agent's standing reminder
is appended to the newest user turn (or the newest checkpoint when that is
the last turn) as-is — never repeated on earlier turns. `reminders.txt`
stores the whole block, tags included; the app does not add them. An unset
reminder uses the default block, and an empty one turns it off. The default
writes `{{name}}` and `{{today}}` rather than frozen values, so a rename or
a new day is picked up on the next run.

`reminders.txt` sits beside the persona, and both are templates.
`agent.yaml` holds the placeholder pattern and flags; the default is
`\{\{([a-zA-Z_][\w.]*)\}\}` with global replacement, and the pattern must
have exactly one capture group. It also records `reminderTagged: true` once
a reminder is stored; a folder from before that marker gets its inner text
wrapped once and the marker written back. The built-in variables are `name`,
`agentId`, `sessionId`, `today` (local calendar date, Intl `sv-SE`), `now`
(ISO timestamp), `language`, `tools` (the model-facing names of the enabled
tools, comma-joined), `connects` (the enabled connectors) and `model` (the
run model's catalog display name, its id when unknown). The tool and
connector lists are settled before the prompts resolve; the model is the
one the run actually uses. A script also sees `localDateTime` as
`YYYY-MM-DD-HH:mm` plus the same `tools`/`connects`/`model` values, but
`localDateTime` is script context, not a template variable; the default
script maps it to `currentDateTime`. An unknown name stays literal, so a
typo is visible. `variables.ts` may return extra values from a synchronous
TypeScript script; it runs in a QuickJS/WASM worker with a memory cap and a
short timeout, never on the UI thread. A syntax, runtime or template error
fails the run with a visible message instead of sending a broken prompt.
Values inserted into the reminder are XML-escaped; persona values are not.

The first agent seeds with the default persona (`DEFAULT_PERSONA`, the text
of `src/app/default-persona.md` inlined at build time via a Vite `?raw`
import); the Persona reset restores it, and the Variables
section resolves the prompts live — a variable table plus folded
system/reminder previews — so a script's output and unknown names are
visible while editing. The preview shows the agent's configuration; session
tool overrides and the picker's model only apply on a real run.

Dynamic values are the person's choice: `today` changes once a day, `now`
and a script-derived `currentDateTime` change every run, `tools`/`connects`/
`model` change with the configuration, and a changing value in the system
prompt or the reminder invalidates the prompt cache from that point.

`toModelMessages` maps thread messages to AI SDK messages. Settled tool
calls replay with their results, images and files replay from their data,
unsettled calls are skipped, and system messages are dropped (they belong
in `instructions`). Only the newest assistant turn replays its reasoning:
the current turn's reasoning is generated by the SDK's own tool loop, and
older thoughts are the largest avoidable part of a long prompt. The newest
two assistant turns replay full tool results; older results become a stable
`[earlier <tool> result omitted: N chars]` placeholder, while the stored
transcript and the UI keep the full copy and the tool can be run again.
User attachments ride the same diet: only the newest two non-command user
turns carry their image/file parts (text-file attachments included); older
ones become `[earlier image omitted: name]` / `[earlier file omitted: name,
N chars]` placeholders. An attachment pinned through its tile
(`custom.pinnedAttachments` on the session sidecar) skips the diet and keeps
replaying; the media tool's `view` action is the re-view path for everything
else. Tool results can carry multimodal content: image parts become file
parts in the SDK's tool-result output so a vision model sees the image
inside the tool loop; the media tool uses that same shape live and on
replay, and openai-compatible providers receive it as a multipart content
array (`image_url`) rather than JSON-stringified base64. A compaction
checkpoint is wrapped in
`<conversation-checkpoint><summary>…</summary></conversation-checkpoint>`
only at the model boundary; the full transcript stays visible.

A session can be one-shot through **No Memory Mode** (the sidebar ⋯ → Dev
toggle writes `noMemory` on `session.json`). Each run then sends only the
current real user turn with all its attachments as model history; earlier
turns and compaction checkpoints never enter the prompt, pinned attachments
are ignored so nothing media-wise crosses turns, and `recall` is not offered
(and omits from `{{tools}}`). The persona, reminder and other tools apply
normally. Messages keep storing and rendering as usual, so turning the mode
off restores full history replay on the next run. Manual `/compact` is
refused with a visible notice and auto-compaction is skipped; the media tool
stays available, though any pin it writes is ignored while the mode is on.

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
off, while the profile-level `github` connector appears only while it is on
and the agent's connectors block allows it. Every description and schema stays
untouched independent of message content. The Python, git and file tools
capture the current agent and session in their `execute` closure, never in
the schema, so opening another conversation does not invalidate the prefix.
Models without tool calling get no tool block at all, and a run with every
switch off and no connector sends none either.

The composer's Upload & Tools menu lists the same catalogue as Preferences.
A session stores only the tools it changed in `custom.tools`; the runtime
merges them over the agent defaults for later runs, so a choice in one
conversation never changes another. A brand-new thread inherits the agent
defaults.

Anthropic caches nothing implicitly, so that dialect gets two ephemeral
cache breakpoints, one on the system persona and one on the last message,
at the default five-minute TTL (no `ttl` field). The history stays
append-only and the persona anchor is deterministic, so the cached prefix
survives later turns.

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
command's indicator, Stop control and failure receipt are reused. No memory
mode sessions skip auto-compaction entirely, and `/compact` leaves the
visible refusal notice instead of running.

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

The `recall` tool recovers only content the model can no longer see; its scope,
actions, matching and limits live in [tools.md](tools.md). A No Memory Mode
session never offers it, and `/compact` and auto-compaction are off in that
mode.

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
MIME types for the same reason. SVG stays an image attachment for preview
and raw references; only the request copy is rasterized to PNG in
`svg-image.ts`, because the major model APIs do not accept `image/svg+xml`
as image input. A text-only model gets the SVG source as text instead. A
transcript never stores the File handle: JSON turns it into `{}`, which
reads back as a truthy non-Blob and makes the preview call `createObjectURL`
on it, so `user-data.ts` strips the handle on write and on read while the
attachment's content keeps the data URL.

## Message source editing

A normal user edit is plain text plus the message's attachments and its
single command. `edit-user-message.tsx` owns that composer; attachments and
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
