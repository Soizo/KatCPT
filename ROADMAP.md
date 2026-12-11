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

The phase in progress is V1.5.3, a defaults-and-rendering batch: the first
agent seeds a full default persona with a Persona reset, prompts gain
`{{tools}}`, `{{connects}}` and `{{model}}` built-ins beside a refreshed
default reminder and an Intl-backed `{{today}}`; the default font stacks
prefer locally installed CJK fonts (README lists the sources); emoji become
a three-mode slot — bundled Twemoji images by default, platform font, or the
legacy custom stack — with images on the rendered surfaces while input
fields stay native (platform emoji while typing); markdown emphasis parses CJK punctuation through
remark-cjk-friendly; image-only and attachment-only turns keep their action
bars; the Variables section shows a live variable table with folded previews
instead of a Test button; and the settings code fields highlight through the
same Shiki themes as markdown code blocks. Chat is the only run mode;
sessions persist as folders, reopen on the last active conversation, and
support rename, delete and auto-titles.

Remaining acceptance: run the app and verify text attachments, SVG rendering,
normal user editing and raw XML references by hand, plus the emoji modes
(rendered images, copy/paste restoration, mode switching) and the code-field
highlighting. The Chinese locale alongside English is the other open slice;
`src/app/i18n.ts` is English-only today.

## Next: Lexical composer (V1.6.0)

Emoji images inside the input itself, on the official
`@assistant-ui/react-lexical` composer: `LexicalComposerInput` replaces the
plain composer input and the normal user editor, with an EmojiNode plugin
(token-mode TextNode subclass rendering the bundled Twemoji SVGs, reusing
`splitEmoji`) so the Lexical engine owns selection, IME and undo — the
transparent-control overlay retired in 1.5.3 could never keep its mirror
aligned with emoji geometry. Slash commands migrate from the custom
`use-slash-menu` to the native TriggerPopover/Directive system, keeping
command execution, compaction and resend; a high-priority Enter plugin keeps
the mid-run interrupt send, and a child plugin routes pasted/dropped files to
the composer's attachments. Settings, code, raw XML and masked fields stay
native.

## After: work mode

Work mode: sessions gain a second way of running, not a second kind of
session — mode belongs to a run, so one conversation can mix chat and work
turns. The composer toggle decides how the next run executes; the per-run
config each message already carries holds the mode. Work mode is
task-oriented, runs on the same managed OpenCode instance as search, reuses
the Luma elements, and persists through the same transcript path.

## Later

The media tool returns reworked for V2: video frame extraction and SVG-to-PNG
rendering were removed from the tool catalogue while the approach is
redesigned; bring the tool back once the rework lands.

Custom MCP search gains arg-shape configurability: the tool name is already
a preference, but the call hardcodes Exa's `{query, numResults}` arguments,
so a server whose tool takes different parameter names cannot work today.

Attachments grow richer: docx/xlsx and other formats, PDF, audio and video,
gated by the catalog's input modalities. Old image/file parts stop replaying
every turn (keep the recent turns, drop older ones from model history, UI still
shows them). Collected images can be viewed and pasted into chat. Session
search, theme color, a right-click interception layer, arrow-key history
navigation, and mail/gmail connectors. Memory (per-session and cross-session),
phone-browser connection (revisits the Tauri-only contract), and a reworked
archive. Multiple profiles gain a picker and per-profile stores; backups grow
an import path.
