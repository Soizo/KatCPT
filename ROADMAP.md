# Roadmap

One phase at a time. The phase in progress owns the work; everything else waits
here until the person starts it. Design rationale belongs in the subsystem
reference under [docs/](docs/), not in this file.

## Now

V1.5.0 shipped: multi-provider search with a keyless Exa default, plain-text
clipboard, streaming edit and actions, the native queue with true interrupt,
mid-run network resume, separate dev/release identities and the single-master-
key secrets store. 1.5.1 fixed the keychain enumeration error on upgrades from
1.0.x; 1.5.2 turned the single search source into a fallback chain: an ordered
list of source instances with per-instance keys, tried in order until one
answers, for both search and page reading, with the adapter audit fixes
(Firecrawl v2, request deadlines, error fidelity) and a transient, quiet
progress line while a search runs. The repository cleanup landed before all
of it: shared helpers, localized registry copies, the giant files split along
their seams, and the docs re woven. Chat is the only run mode; sessions
persist as folders, reopen on the last active conversation, and support
rename, delete and auto-titles.

Remaining acceptance: run the app and verify text attachments, SVG rendering,
normal user editing and raw XML references by hand. The Chinese locale
alongside English is the other open slice; `src/app/i18n.ts` is English-only
today.

## Next: work mode and composer follow-ups

Composer follow-ups: the edit composer's replace input must subscribe to model
capabilities instead of snapshotting `attachmentAccept()` at render; the command
chip needs a chevron affordance for its replace menu; recheck command-attachment
cleanup if edit attachments ever become asynchronous.

After these, work mode: sessions gain a second way of running, not a second kind
of session — mode belongs to a run, so one conversation can mix chat and work
turns. The composer toggle decides how the next run executes; the per-run config
each message already carries holds the mode. Work mode is task-oriented, runs on
the same managed OpenCode instance as search, reuses the Luma elements, and
persists through the same transcript path.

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
shows them). Image-only and attachment-only messages become editable; collected
images can be viewed and pasted into chat. Session search, a dev/daily app split,
theme color, a right-click interception layer, arrow-key history navigation, and
mail/gmail connectors. Memory (per-session and cross-session), phone-browser
connection (revisits the Tauri-only contract), and a reworked archive. Multiple
profiles gain a picker and per-profile stores; backups grow an import path.
