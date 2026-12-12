# Contributing

Reference for agents working in the repository. The contract is
[AGENTS.md](AGENTS.md); the visual rules are [DESIGN.md](DESIGN.md). This file
covers setup, layout and commands, and does not restate rules.

## Setup

Prerequisites and the quick start live in [README.md](README.md). In short:

```bash
npm install
npm run tauri dev
```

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
| `cargo check --manifest-path src-tauri/Cargo.toml` | Rust changes                                 |

CI runs `format:check`, `lint`, `test`, `build` and `cargo check`.

## Project layout

```text
src/app/             app code: shell, runtime, store, preferences, tools
src/components/      registry components (generated; maintained i18n copies excepted)
src/hooks/           registry hooks (generated)
src/index.css        theme and styles (generated, maintained edits)
src/main.tsx         chat entry
src/preferences.tsx  preferences entry
src-tauri/src/       Rust shell: lib.rs plus workspace/git/secrets/gh/chat_agents
scripts/             install-time helpers
docs/                subsystem reference
```

The file-by-file map lives in [docs/architecture.md](docs/architecture.md).

## Where things live

| Topic                                                  | File                                         |
| ------------------------------------------------------ | -------------------------------------------- |
| App shell, store, sessions, windows, keychain, signing | [docs/architecture.md](docs/architecture.md) |
| Providers, AI SDK, caching, compaction, attachments    | [docs/runtime.md](docs/runtime.md)           |
| Search, Python, git, GitHub                            | [docs/tools.md](docs/tools.md)               |
| Registry copies, i18n, KaTeX, fonts                    | [docs/ui.md](docs/ui.md)                     |
| Version bump, release workflows, CI                    | [docs/release.md](docs/release.md)           |

## Releasing

Two manual workflows own the version and the release: **Bump Version** writes
the version across npm and Cargo and commits it; **Release** builds the macOS
bundle, creates the tag and publishes. Details in
[docs/release.md](docs/release.md).

## Code style

Project files only — registry files are excluded in `.prettierignore`. Double
quotes, semicolons, two-space indent, trailing commas, 80 columns. Component
files start capitalized (`App.tsx`), other files lowercase. Everything in code
is English; comments explain why, in one line. All visible words go through
`src/app/i18n.ts`; fixed product names, keys and paths stay literal; locale
names stay in their own language.
