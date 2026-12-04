# Roadmap

One phase at a time. The phase in progress owns the work; everything else
waits here until the person starts it. Design rationale belongs in the
subsystem reference under [docs/](docs/), not in this file.

## Now

Chat is the only run mode. Sessions persist as folders, reopen on the last
active conversation, and support rename, archive, delete and auto-titles.
Providers, keychain keys, the AI SDK runtime, search, the Python workspace,
the GitHub connector and the release workflows are landed and receive fixes
only.

The remaining slice is the Chinese locale alongside English; `src/app/i18n.ts`
is English-only today.

## Next: work mode

Sessions gain a second way of running, not a second kind of session: mode
belongs to a run, so one conversation can mix chat and work turns. The composer
toggle decides how the next run executes, and the per-run config each message
already carries holds the mode — no storage migration, no session-level field.
Work mode is task-oriented: longer-running tool work with progress the person
can leave and return to. It runs on the same managed OpenCode instance as
search, reuses the Luma elements, and persists through the same transcript
path.

## Later

Attachments grow richer: PDF, audio and video, gated by the catalog's input
modalities and kept inline under the ~10MB raw cap. DeepSeek documents need its
Files API upload path; Gemini file URIs stay deferred because they expire.
Multiple profiles gain a picker and per-profile stores, backups grow an import
path, and session search arrives once there are enough sessions to search. The
right-click menu gets its own interception layer; today it falls through to the
webview menu.
