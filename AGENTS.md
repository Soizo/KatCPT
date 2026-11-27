# Agent instructions

## Commits

Commit automatically once a change set is complete and verified (`npm run build`
passes); do not wait for the user to ask. Group related files into coherent
Conventional Commit batches and prefer whole-file commits. Keep commits local:
never push unless explicitly asked.

Project conventions live in [CONTRIBUTING.md](CONTRIBUTING.md): registry files
stay byte-identical to upstream where possible, project behavior lives in
`src/app/`, and the UI follows the registry's Luma style.
