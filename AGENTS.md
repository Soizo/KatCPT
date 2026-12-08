你不太擅长用 cua。遇到那种操作不方便的同时必要的步骤，**必须**找人类帮忙。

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

- Verify with `npm run build`, `npm test`, and `cargo check` for Rust changes.
  Then commit; do not wait to be asked.
- Use Conventional Commits, grouped into coherent batches, whole files.
- Keep commits local. Never push unless asked.
- Send all user state through `src/app/user-data.ts`; never localStorage.
- Keep every visible string in `src/app/i18n.ts`.
- Keep credentials in the OS keychain; documents hold references only.
- Prefer a mature dependency, existing service or tool already on the machine
  over a custom implementation.

## Never

- Hand-edit registry files under `src/components/`, `src/hooks/`,
  `src/lib/utils.ts` or `src/index.css`.
- Duplicate logic or styling that already exists.
- Build GUI automation for hover states, window chrome, drag and drop or
  native dialogs. Ask for a screenshot or a yes/no instead.

## Tests

- Keep only tests that pin a real regression, a security or data-loss boundary,
  or non-obvious logic with several branches.
- Extend an existing test file before adding another one.
- Do not test trivial wiring, constants, type shapes or duplicate coverage;
  never add tests just to raise the count.

## Read when

| Touching                                    | Read                                         |
| ------------------------------------------- | -------------------------------------------- |
| Anything visible                            | [DESIGN.md](DESIGN.md) (always)              |
| Storage, windows, keychain                  | [docs/architecture.md](docs/architecture.md) |
| Providers, caching, compaction, attachments | [docs/runtime.md](docs/runtime.md)           |
| Search, Python, git, GitHub                 | [docs/tools.md](docs/tools.md)               |
| Registry copies, i18n, emoji, KaTeX, fonts  | [docs/ui.md](docs/ui.md)                     |
| Version, release, CI                        | [docs/release.md](docs/release.md)           |

## Finish

Run the checks above, commit, and report what changed and what you verified.
