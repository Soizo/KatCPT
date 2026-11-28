# Roadmap

KatCPT grows in phases. Each phase ships complete and verified before the next
one starts; the phase in progress owns the current work, and everything else
waits its turn here instead of leaking into the code early.

## Now: user data and chat mode

The store is settled: preferences live in one hand-editable `user-data.yaml`
(profiles, prefs, agent catalog), and every session owns a folder
`sessions/<id>/` with a `session.json` sidecar and an append-only
`messages.jsonl` transcript — the format agent CLIs use regularly for session
history, chosen because history is machine-written, not preferences. Session ids
are globally unique, sessions belong to an agent, and the single-file era
migrates into folders on first launch. Chat is the only run mode today:
conversations persist, the last active one reopens, and rename, archive,
delete and auto-titles all write through the store.

What remains in this phase is the chat itself becoming real: a model adapter
behind the mock runtime, and the Chinese locale alongside English. Provider
credentials join the profile as references only — the secret itself lives in
the OS keychain (macOS Keychain, Windows Credential Manager, Linux Secret
Service), never in plaintext in the YAML or a transcript, and the keychain
calls stay thin commands beside the file ones. The desktop shell (traffic
lights, drag regions, Luma markdown) is done and only receives fixes.

## Next: work mode

Sessions gain a second way of running, not a second kind of session: mode is
not fixed per session, so one conversation can mix chat turns and work turns.
A toggle in the composer decides how the next run executes, and the per-run
config each transcript entry already carries is where the mode rides along —
no storage migration, no session-level mode field. Work mode is task-oriented
rather than conversational: longer-running agent work with tools and progress
a user can leave and return to. Its UI reuses the registry elements and the
Luma system; its runtime reuses the same persistence path, so work turns
survive restarts exactly like chat ones.

## Later

Attachments become files inside the session folder (`attachments/`) with the
transcript referencing names instead of embedding bytes. Multiple profiles
get a picker and per-profile stores. Backups grow an import path to match the
export, and session search arrives once there are enough sessions to search.
Nothing here is scheduled; each item enters the current phase only when the
user asks for it.
