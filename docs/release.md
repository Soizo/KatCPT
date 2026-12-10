# Release

Read when changing versions, tags, bundles or CI.

## Workflows

Two manual workflows in `.github/workflows` own the version and the release.

**Bump Version** takes a version such as `0.6.0`, writes it to `package.json`,
`package-lock.json`, `src-tauri/Cargo.toml` and `Cargo.lock`, runs the checks,
then commits `Release <version>` and pushes.

**Release** reads the version from `package.json` (or the dispatched input),
refuses an existing tag or release, runs the checks, builds the macOS bundle
with `npm run tauri build`, creates the annotated `v<version>` tag, and
publishes a pre-release with the dmg attached. The tag belongs to the release
run, not the bump, so a version can be bumped and reviewed before it ships.

Both use the default `GITHUB_TOKEN` with `contents: write`; no extra secrets.
Pushes made with that token do not start CI, which is why the bump workflow runs
the checks itself.

## Manual fallback

The same steps locally, when the workflows are not the right tool:

```bash
npm version 0.5.1 --no-git-tag-version
# set version in src-tauri/Cargo.toml and the katcpt entry in Cargo.lock
cargo check --manifest-path src-tauri/Cargo.toml
npm run build && npm test
git add package.json package-lock.json src-tauri/Cargo.toml src-tauri/Cargo.lock
git commit -m "Release 0.5.1"
npm run tauri build
```

Then create the annotated tag (`KatCPT <version> (alpha)` for a pre-release),
push it, and attach `src-tauri/target/release/bundle/dmg/*.dmg` to a GitHub
release. The release body carries the install note: the build is unsigned and
not notarized, so the first open is right-click → Open, or
`xattr -dr com.apple.quarantine /Applications/KatCPT.app`.

## Signing

Release builds need a real signing identity; the bundles published by the
Release workflow are unsigned and not notarized, hence the install note
above. Dev builds pin the self-signed "KatCPT Dev" identity
(`src-tauri/scripts/dev-cert.sh` plus the cargo runner in
`src-tauri/.cargo/config.toml`) so a rebuild keeps its keychain grant; the
rules live in [architecture.md](architecture.md).

## CI

`.github/workflows/ci.yml` runs on every push and pull request:
`npm run format:check`, `npm run lint`, `npm test`, `npm run build`, then
`cargo check` on Ubuntu with the Tauri system dependencies.

## Version display

Preferences → About reads the installed version through Tauri's `getVersion`,
so the row matches the bundle rather than a hand-written constant.
