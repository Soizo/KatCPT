# Release

Read when changing versions, tags, bundles or CI.

## Release builds run locally

By convention the macOS release bundle is built on the developer's machine,
not on GitHub Actions: the hosted macOS runners are frequently unavailable or
too slow, so `npm run tauri build` runs locally and the resulting dmg is
attached to the GitHub release. The version bump and checks run before the
build.

## Bump and release steps

```bash
npm version <version> --no-git-tag-version
# set version in src-tauri/Cargo.toml and the katcpt entry in Cargo.lock
cargo check --manifest-path src-tauri/Cargo.toml
npm run build && npm test
git add package.json package-lock.json src-tauri/Cargo.toml src-tauri/Cargo.lock
git commit -m "Release <version>"
npm run tauri build
```

## Doc scan

Before tagging, scan the docs for stale feature names, volatile counts, routing
gaps and dead links; fix them in the release commit. ROADMAP.md and
CONTRIBUTING.md no longer exist — do not reference them.

Then create the annotated `v<version>` tag, push it, and attach
`src-tauri/target/release/bundle/dmg/*.dmg` to a GitHub release, e.g.
`gh release create v<version> --title "KatCPT <version>" --notes "<notes>" <dmg>`.
The release body carries the install note: the build is unsigned and not
notarized, so the first open is right-click → Open, or
`xattr -dr com.apple.quarantine /Applications/KatCPT.app`.

## Optional GitHub workflows

Two manual workflows in `.github/workflows` can also bump and release when a
hosted macOS runner is available. **Bump Version** writes the version across
`package.json`, `package-lock.json`, `src-tauri/Cargo.toml` and `Cargo.lock`,
runs the checks, then commits `Release <version>` and pushes. **Release** reads
the version, refuses an existing tag or release, runs the checks, builds the
macOS bundle, creates the annotated `v<version>` tag and publishes a pre-release
with the dmg attached. Both use the default `GITHUB_TOKEN` with
`contents: write`; pushes made with that token do not start CI, which is why the
bump workflow runs the checks itself. Local builds are the default; these are
the fallback.

## Signing

Release builds need a real signing identity; the published bundles are unsigned
and not notarized, hence the install note above. Dev builds pin the self-signed
"KatCPT Dev" identity (`src-tauri/scripts/dev-cert.sh` plus the cargo runner in
`src-tauri/.cargo/config.toml`) so a rebuild keeps its keychain grant; the rules
live in [architecture.md](architecture.md).

## CI

`.github/workflows/ci.yml` runs on every push and pull request:
`npm run format:check`, `npm run lint`, `npm test`, `npm run build`, then
`cargo check` on Ubuntu with the Tauri system dependencies.

## Version display

Preferences → About reads the installed version through Tauri's `getVersion`,
so the row matches the bundle rather than a hand-written constant.
