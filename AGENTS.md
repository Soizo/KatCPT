# Agent instructions

## Commits

Commit automatically once a change set is complete and verified (`npm run build`
passes); do not wait for the user to ask. Group related files into coherent
Conventional Commit batches and prefer whole-file commits. Keep commits local:
never push unless explicitly asked.

Project conventions live in [CONTRIBUTING.md](CONTRIBUTING.md) (workflow, layout,
code style) and [DESIGN.md](DESIGN.md) (visual system): registry files stay
byte-identical to upstream where possible, project behavior lives in `src/app/`,
and the UI follows the registry's Luma style.

## User data

User-owned state is hierarchical — user profiles contain agents, agents own
sessions, preferences live on the profile. Preferences are hand-editable YAML
(`user-data.yaml`: profiles, prefs, agent catalog); session history is not
preferences, so each session owns a folder (`sessions/<id>/session.json` plus an
append-only `messages.jsonl` transcript, the format agent CLIs use), session
ids globally unique. All reads and writes go through
`src/app/user-data.ts` (the Rust commands in `src-tauri` only move bytes).
Credentials and other sensitive values are never plaintext on disk: the YAML
and transcripts hold references only, the secrets themselves belong to the OS
keychain when they land.
Never touch localStorage elsewhere; `user-data.ts` reads it once to migrate the
old web version's keys into the file.

## Reuse before writing

Never hand-roll what already exists. Look for an official assistant-ui element
or primitive first; if none covers the need, fall back to the shadcn registry
(same Luma style, e.g. `npx shadcn add switch`); then to an existing project
component, helper, or style token (`surfaces.tsx`, `utils/`, the ui kit). Write
new code only when nothing reusable covers the need. Never keep two copies of
the same logic or styling — extract it once and share it. Extend official
components through props, wrappers, or `src/app/overrides.css`; do not restyle
registry copies by hand. All visible copy lives in `src/app/i18n.ts`; the
copy-bearing registry elements we render are maintained i18n copies (list in
CONTRIBUTING.md), everything else stays byte-identical to upstream.
