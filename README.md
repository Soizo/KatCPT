# KatCPT _(katcpt)_

A desktop AI chat app built on assistant-ui and Tauri. Early stage: the
interface is real, the model is mocked.

KatCPT is being built into a complete AI chat product. What works today is the interface:
a session list sidebar, a conversation with streaming replies, and a composer that accepts
file attachments. Components come from the official
[assistant-ui](https://www.assistant-ui.com/) registry in its **Luma** style; the
visual system is recorded in [DESIGN.md](DESIGN.md), and project behavior
lives in `src/app/`.

The model behind it is still a local mock that echoes your message back, so the whole
interface can be exercised without a backend or an API key.

User data lives under the app data directory
(`~/Library/Application Support/com.katcpt.app/` on macOS): preferences, profiles
and the agent catalog in one editable `user-data.yaml`, and each session in
its own folder `sessions/<id>/` with a metadata sidecar and an append-only
transcript. The sidebar's Settings button opens Preferences; its Data section
shows the path, reveals the file, and reloads it
after you edit it.

The folder is named `KatCPT` and the npm package is `katcpt`, because npm package names
must be lowercase.

## Install

Requires Node.js 20.19+ or 22.12+, and a Rust toolchain (see
[tauri.app](https://tauri.app/start/prerequisites/) for platform setup).

```bash
git clone <repository-url>
cd KatCPT
npm install
```

## Usage

Run the desktop app in development:

```bash
npm run tauri dev
```

Then, in the app window:

```text
1. Type a message and press Enter — the mock model streams a reply.
2. Click + to attach an image or a text file, then send.
3. Click an image attachment to open the full-size preview.
4. Click New Thread in the sidebar to start a fresh conversation.
```

Other commands:

```bash
npm run tauri build  # bundle the desktop app (src-tauri/target/release/bundle)
npm run build        # type-check and build the frontend to dist/
npm run lint         # oxlint
npm run format       # prettier, project files only
```

## Status

Early. The chat interface is in place and works end to end against the mock model,
and conversations persist: each session owns a folder under the app data directory
with an append-only transcript, so restarting the app reopens the last conversation.

Not there yet: a real model behind the runtime. See [ROADMAP.md](ROADMAP.md) for
the phases.

## Contributing

Issues and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md)
first — it covers the project layout, the rule about not editing registry files by hand,
and the code style.

## License

[Apache-2.0](LICENSE) © 2026 soizoktantas
