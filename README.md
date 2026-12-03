<p align="center">
  <img src="public/favicon.png" width="96" height="96" alt="KatCPT icon">
</p>

<h1 align="center">KatCPT</h1>

<p align="center">KatCPT is a kat for your cpt chat and work.</p>

A local-first desktop AI chat app built with [Tauri](https://tauri.app/) and
[assistant-ui](https://www.assistant-ui.com/). Conversations are plain files,
provider keys stay in the OS keychain, and Python runs in a sandboxed
workspace.

## Run

Requires Node.js 20.19+ or 22.12+, Rust 1.90+, and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/).

```bash
git clone https://github.com/soizo/KatCPT.git
cd KatCPT
npm install
npm run tauri dev
```

`npm run tauri build` bundles the desktop app. Packaged builds live on
[Releases](https://github.com/soizo/KatCPT/releases).

## Docs

[CONTRIBUTING.md](CONTRIBUTING.md) covers the layout and code style,
[ROADMAP.md](ROADMAP.md) the phases, and [DESIGN.md](DESIGN.md) the visual
system.

## License

[Apache-2.0](LICENSE) © 2026 soizoktantas.
