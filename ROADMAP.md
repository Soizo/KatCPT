# Roadmap

One phase at a time. The phase in progress owns the work; everything else waits
here until the person starts it. Design rationale belongs in the subsystem
reference under [docs/](docs/), not in this file.

## Now

The repository cleanup has landed: shared helpers, localized registry copies,
the giant files split along their seams, and the docs re woven. Chat is the
only run mode; sessions persist as folders, reopen on the last active
conversation, and support rename, delete and auto-titles. Providers, keychain
keys, the AI SDK runtime, search, the Python workspace, the GitHub connector
and the release workflows are landed and receive fixes only.

Remaining acceptance: run the app and verify text attachments, SVG rendering,
normal user editing and raw XML references by hand. The Chinese locale
alongside English is the other open slice; `src/app/i18n.ts` is English-only
today.

## Next: search and clipboard

Search becomes multi-provider with a stable, user-chosen source: Exa, Firecrawl
and Tavily adapters plus custom sources (a SearXNG instance, a custom HTTP API,
a custom MCP server), selected in Preferences → Search with keys in the
keychain. `webfetch` reads locally first and falls back to the chosen provider's
extract; the Jina fallback is removed. A keyless Exa default keeps search
working out of the box.

Clipboard normalizes to plain text: copy writes plain text other apps can read;
paste is plain text everywhere except the composer's image/attachment paste.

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
