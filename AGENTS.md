# Agent instructions

This file is the contract. Read it and [DESIGN.md](DESIGN.md) before any task.
DESIGN.md wins on anything visible; this file wins everywhere else. The user's
current request wins over both for the task at hand.

## Before you start

Read the request against the code first. If the behaviour already exists,
report the file and line that prove it and change nothing — an empty diff is a
valid answer.

Use what already exists, in this order: an official assistant-ui element or
primitive, the shadcn registry in the Luma style, then a project component,
helper or token. Extend official components through props, wrappers or
`src/app/overrides.css`.

Simple, mechanical work — especially command-line work — is yours. Do it
directly instead of asking.

## Must

- Verify with `npm run build`, `npm test`, and for Rust changes both
  `cargo test` and `cargo check`. Then commit coherent verified batches
  locally; do not push.
- Conventional Commits, coherent batches, whole files. Keep commits local;
  never push unless asked.
- All user state through `src/app/user-data.ts`; never localStorage.
- Every visible string in `src/app/i18n.ts`.
- Credentials in the OS keychain; documents hold references only.
- Read an unknown catch cause with `errorMessage()` from
  `src/app/error-message.ts`; never re-copy the ternary.
- Prefer a mature dependency, existing service or tool already on the machine
  over a custom implementation.

## Never

- Hand-edit registry files under `src/components/`, `src/hooks/`,
  `src/lib/utils.ts` or `src/index.css` unless the exact file and modification
  are in the maintained allowlist in [docs/ui.md](docs/ui.md). Unlisted files
  stay byte-identical to upstream; never add to the allowlist without asking.
- Give settings rows free-text explanations. Row descriptions render only
  through `SettingHelp` with a typed `helpKey` from
  `src/app/setting-help.tsx`; adding a key requires the person's explicit
  approval.
- Duplicate logic or styling that already exists.
- Build GUI automation for hover states, window chrome, drag and drop or
  native dialogs. Ask for a screenshot or a yes/no instead.
- README.md is for the person and users, never for AI; write no AI
  instructions there and route AI to it for no rules.

## Commands

| Command                                            | Does                                         |
| -------------------------------------------------- | -------------------------------------------- |
| `npm run tauri dev`                                | run the desktop app                          |
| `npm run tauri build`                              | type-check, build and bundle the app         |
| `npm run build`                                    | type-check and build the frontend to `dist/` |
| `npm test`                                         | vitest                                       |
| `npm run lint`                                     | oxlint                                       |
| `npm run format`                                   | prettier on project files                    |
| `npm run format:check`                             | prettier check                               |
| `cargo check --manifest-path src-tauri/Cargo.toml` | Rust type-check                              |
| `cargo test --manifest-path src-tauri/Cargo.toml`  | Rust unit tests                              |

## Tests

Keep only tests that pin a real regression, a security or data-loss boundary,
or non-obvious logic with several branches. Extend an existing suite when its
setup matches; create a focused test file when a subsystem's setup or
lifecycle differs. Do not test trivial wiring, constants, type shapes or
duplicate coverage.

## Docs

Every doc except README.md is written for AI: imperative, dense, scannable,
English; tables for enumerations. Each fact lives in one doc; others
cross-reference. Update a doc in the same commit as the feature it describes.
Write current rules, landmines and mechanics only — no changelog narrative
(history lives in git and releases) and no volatile census (hardcoded counts
or line numbers that drift). A doc's opening line summarizes its scope (not an exhaustive heading list);
the Read-when table below is the only task-routing source. Do not create new
.md files without the person's approval; new topics join the existing five.
Keep topic docs lean by removing duplicate facts, never by dropping active
landmines to hit a line count.

## Read when

| Touching                                                                    | Read                                         |
| --------------------------------------------------------------------------- | -------------------------------------------- |
| Anything visible                                                            | [DESIGN.md](DESIGN.md) (always)              |
| Storage, windows, keychain                                                  | [docs/architecture.md](docs/architecture.md) |
| Providers, caching, compaction, attachments, slash commands, message source | [docs/runtime.md](docs/runtime.md)           |
| Search, Python, git, GitHub, questions                                      | [docs/tools.md](docs/tools.md)               |
| Registry copies, i18n, emoji, KaTeX, fonts, settings field undo             | [docs/ui.md](docs/ui.md)                     |
| Version, release, CI                                                        | [docs/release.md](docs/release.md)           |

## Finish

- Run the checks above, commit, and report what changed and what you verified.
- Docs: the feature's doc landed in the same commit, no new volatile counts,
  no new .md files.
