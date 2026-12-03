# Agent instructions

## Commits

Commit automatically once a change set is complete and verified (`npm run
build` and `npm test` pass; `cargo check` for Rust changes); do not wait for
the user to ask. Group related files into coherent Conventional Commit
batches and prefer whole-file commits. Keep commits local: never push unless
explicitly asked.

Project conventions live in [CONTRIBUTING.md](CONTRIBUTING.md) (workflow,
layout, code style) and [DESIGN.md](DESIGN.md) (visual system).

## User data

User-owned state is hierarchical: profiles contain agents, agents own
sessions, preferences live on the profile. Each agent is a folder of its own
(`agents/<id>/`: `agent.yaml`, `system.txt` persona, `sessions/`); the YAML
keeps the profile, the agent order and the provider entries. All reads and
writes go through `src/app/user-data.ts`; the Rust commands in `src-tauri`
only move bytes. Never touch localStorage. Credentials and other sensitive
values are never plaintext on disk — documents hold references, the secrets
belong to the OS keychain when they land.

## Reuse before writing

Never hand-roll what already exists: official assistant-ui element or
primitive first, then the shadcn registry in the same Luma style, then an
existing project component, helper, or style token. Never keep two copies of
the same logic or styling. Extend official components through props,
wrappers, or `src/app/overrides.css`; do not restyle registry copies by hand.
All visible copy lives in `src/app/i18n.ts`; the copy-bearing registry
elements we render are maintained i18n copies (list in CONTRIBUTING.md),
everything else stays byte-identical to upstream.

## Check before changing

Read the request against the code first. If the behaviour already exists as
asked for, report that with the file and line that proves it and change
nothing — an empty diff is a valid answer. Do not add a second implementation
or reshuffle working code to look busy.

## Don't make it hard for yourself

Hard to automate, easy for the person is the person's job. Hover states,
window chrome, drag and drop, native dialogs and anything that needs a real
pointer or a human eye: ask for a screenshot or a yes/no instead of building
GUI automation around it.

Prefer mature open-source projects and the infrastructure already at hand
over a custom implementation: a small well-maintained dependency, an existing
service, or a tool that already runs on the machine beats code we would own
and debug. Hand-rolled is the last resort, not the first instinct.

Simple, mechanical work — especially command-line work — is the agent's own;
do that directly rather than asking.
