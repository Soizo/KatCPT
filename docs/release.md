# Release

Read when changing versions, tags, bundles or CI.

## Platform and signing

KatCPT releases target macOS only. Published bundles are intentionally unsigned
and not notarized: first open is right-click → Open, or
`xattr -dr com.apple.quarantine /Applications/KatCPT.app`. Release workflows and
the GitHub release body carry this note. Fixed code-signing identity is a **dev
build** mechanism (`src-tauri/scripts/dev-cert.sh` plus `dev-sign.sh` cargo
runner) so dev keychain grants survive rebuilds; release bundles do not require
a fixed signing identity.

`dev-cert.sh` imports the self-signed private key restricted to
`/usr/bin/codesign` (never `-A`) with a random PKCS#12 password. When an identity
is present, `dev-sign.sh` fails the launch rather than falling back to ad-hoc.

## Release builds run locally

By convention the macOS DMG is built on the developer's machine and attached to
the GitHub release. The version bump and checks run before building.

## Bump and release steps

`package.json`, `src-tauri/Cargo.toml` and the `katcpt` entry in `Cargo.lock`
must all carry `<version>` before tagging:

```bash
npm version <version> --no-git-tag-version
# set the matching version in src-tauri/Cargo.toml and Cargo.lock
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml
npm run format:check && npm run lint && npm test && npm run build
git add package.json package-lock.json src-tauri/Cargo.toml src-tauri/Cargo.lock
git commit -m "Release <version>"
npm run tauri build
```

`npm run tauri build` runs the frontend build; its Pyodide plugin verifies the
entire numpy/matplotlib/sympy lock closure by SHA-256 and fails on missing or
corrupted wheels rather than producing a broken Python runtime.

## Doc scan

Before tagging, scan docs for stale feature names, volatile counts, routing
gaps and dead links; fix them in the release commit. Retired roadmap or contributing docs no longer exist — never reference them.

Create annotated tag `v<version>`, push it, and attach
`src-tauri/target/release/bundle/dmg/*.dmg` to a GitHub release. Keep the
unsigned/Gatekeeper install note and a release model requirement note (Demo is
dev-only).

## Optional GitHub workflows

- **Bump Version** writes package.json, package-lock.json, Cargo.toml and
  Cargo.lock to the requested version, asserts package/Cargo match, runs tests
  and frontend build, commits `Release <version>` and pushes.
- **Release** accepts an optional version that must exactly match package.json
  and Cargo.toml. It refuses an existing GitHub release. A remote tag left by a
  previously failed run is reusable only when its commit equals `HEAD`; missing
  tags are created and pushed only after checks and the DMG build succeed.
  `gh release create` runs last. Both use `contents: write`; token pushes do not
  trigger CI, so checks run inside the workflows. Local builds remain default.

## CI

`.github/workflows/ci.yml` runs on push and pull request:

- Ubuntu `check`: format:check, lint, npm test, build, `cargo test`, `cargo check`.
- macOS `rust-macos`: npm ci, build (to materialize frontendDist), `cargo test`,
  `cargo check`, covering macOS-only Security.framework and window code.

Dependabot groups only patch updates for npm and Cargo; minor updates (including
breaking `0.x` minors) arrive separately so failures can be bisected.
