# Roadmap

One phase at a time. The phase in progress owns the work; everything else waits
here until the person starts it. Design rationale belongs in the subsystem
reference under [docs/](docs/), not in this file.

## Now

V1.5.0 shipped: multi-provider search with a keyless Exa default, plain-text
clipboard, streaming edit and actions, the native queue with true interrupt,
mid-run network resume, separate dev/release identities and the single-master-
key secrets store. 1.5.1 fixed the keychain enumeration error on upgrades from
1.0.x; 1.5.2 turned the single search source into a fallback chain with the
adapter audit fixes and a transient progress line. The repository cleanup
landed before all of it.

V1.5.3 shipped the defaults-and-rendering batch: the first agent seeds a full
default persona with a Persona reset, prompts gain `{{tools}}`, `{{connects}}`
and `{{model}}` built-ins beside a refreshed default reminder and an
Intl-backed `{{today}}`; the default font stacks prefer locally installed CJK
fonts (README lists the sources);
markdown emphasis parses CJK punctuation through remark-cjk-friendly;
image-only and attachment-only turns keep their action bars; the Variables
section shows a live variable table with folded previews instead of a Test
button; and the settings code fields highlight through the same Shiki themes
as markdown code blocks. Chat is the only run mode; sessions persist as
folders, reopen on the last active conversation, and support rename, delete
and auto-titles.

V1.6.0 shipped the Lexical composer: the official
`@assistant-ui/react-lexical` `LexicalComposerInput` replaces the plain
composer input and the normal user editor, so the engine owns selection, IME
and undo. Slash commands ride the native
TriggerPopover/Directive system with the inline chip; a leading known command
token in the draft is a command turn. Critical-priority plugins keep the
textarea Enter semantics (mid-run interrupt send, steer hotkey, compaction
stop) and plain-text-only copy/cut; pasted files become attachments. The
select-all copy chrome leak is fixed (WKWebView reports the non-selectable
flag only under `-webkit-user-select`). Settings, code, raw XML and masked
fields stay native.

The emoji rework landed as a font, not images: the bundled Twemoji Clean
color font leads the four font stacks (Preferences → Fonts switches to the
platform font), covering prose, chrome and every input field with native
clipboard, IME and undo; an sbix bitmap strike keeps theme and selection
repaints clean on WebKit.

V1.6.2 shipped the search-and-media batch: the settings code fields are
real CodeMirror 6 editors (regex through a project StreamLanguage tokenizer)
with an Open in Editor action that applies external saves live; session
search ranks id prefixes, titles and branch-aware message matches with
snippet lines, and clicking a result reveals the exact message; a ⌘F find
bar searches the open session with the same reveal. Compaction runs per
session through a command-run registry — switching sessions no longer
aborts it, the sidebar shows its working indicator, summaries disable
reasoning, clip thoughts and reduce chunks in parallel, and auto-compact
triggers at run completion for background sessions too. The composer uses
the upstream queue default (the interrupt override is gone) and queues sends
during compaction. The minimap caps at half the viewport with wheel-window
scrolling and names command and checkpoint turns. The media tool returns as
an image tool (view/fetch/svg_png/info/resize): the model collects web
images into the workspace, sees them through vision-gated tool results and
shows them in replies. Old attachments stop replaying after the newest two
user turns unless pinned; pins live on the session sidecar and the media
tool's view action is the re-view path.

Remaining acceptance: the slices that need real trusted input or hover —
normal user Edit (hover the bubble, cmd/ctrl+enter submits, Escape cancels),
file paste into the composer (WebKit refuses paste from synthetic events),
and IME composition. The Chinese locale alongside English is the other open
slice; `src/app/i18n.ts` is English-only today.

## Next: work mode

Work mode: sessions gain a second way of running, not a second kind of
session — mode belongs to a run, so one conversation can mix chat and work
turns. The composer toggle decides how the next run executes; the per-run
config each message already carries holds the mode. Work mode is
task-oriented, runs on the same managed OpenCode instance as search, reuses
the Luma elements, and persists through the same transcript path.

## Later

The media tool's video frame extraction stays deferred: the image tool
shipped in 1.6.2 without it, and a native (AVFoundation) path is the
candidate when it returns.

Custom MCP search gains arg-shape configurability: the tool name is already
a preference, but the call hardcodes Exa's `{query, numResults}` arguments,
so a server whose tool takes different parameter names cannot work today.

Attachments grow richer: docx/xlsx and other formats, PDF, audio and video,
gated by the catalog's input modalities. Theme color, a right-click
interception layer, arrow-key history navigation, and mail/gmail connectors.
Memory (per-session and cross-session), phone-browser connection (revisits
the Tauri-only contract), and a reworked archive. Multiple profiles gain a
picker and per-profile stores; backups grow an import path.
