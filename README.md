# KatCPT _(katcpt)_

A desktop AI chat app built on assistant-ui and Tauri. Early stage: the
interface is real, and models run through your own provider keys.

KatCPT is being built into a complete AI chat product. What works today is the interface:
a session list sidebar, a conversation with streaming replies, and a composer that accepts
file attachments. Components come from the official
[assistant-ui](https://www.assistant-ui.com/) registry in its **Luma** style; the
visual system is recorded in [DESIGN.md](DESIGN.md), and project behavior
lives in `src/app/`.

Models come from providers you configure in Preferences → Models: pick from
a catalog fetched from [models.dev](https://models.dev), paste an API key
(stored in the OS keychain, never in a file), and toggle the models you want
in the picker. A built-in Demo provider streams a markdown showcase without
any key, so a fresh install works out of the box.

User data lives under the app data directory
(`~/Library/Application Support/com.katcpt.app/` on macOS): preferences, profiles,
the agent catalog and provider entries in one editable `user-data.yaml`, and each
session in its own folder `sessions/<id>/` with a metadata sidecar and an append-only
transcript. Preferences → Data shows the path, reveals the file, and reloads it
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
1. Type a message and press Enter — the Demo model streams a reply.
2. Add a provider in Preferences → Models to chat with a real model.
3. Click + to attach an image or a text file, then send.
4. Click an image attachment to open the full-size preview.
5. Click New Session in the sidebar to start a fresh conversation.
```

Other commands:

```bash
npm run tauri build  # bundle the desktop app (src-tauri/target/release/bundle)
npm run build        # type-check and build the frontend to dist/
npm run lint         # oxlint
npm run format       # prettier, project files only
```

## Status

Early. The chat interface works end to end: Demo runs without a key, and
configured providers stream real replies through the AI SDK. Conversations
persist: each session owns a folder under the app data directory with an
append-only transcript, so restarting the app reopens the last conversation.
Each session can also run Python in a sandboxed workspace with numpy,
matplotlib and sympy, keep the files it creates, and version them with local
git.

Not there yet: the Chinese locale and work mode. See [ROADMAP.md](ROADMAP.md)
for the phases.

## Contributing

Issues and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md)
first — it covers the project layout, the rule about not editing registry files by hand,
and the code style.

## License

[Apache-2.0](LICENSE) © 2026 soizoktantas

The Python sandbox runs [Pyodide](https://pyodide.org) (MPL-2.0). Provider
marks are drawn from opencode's MIT-licensed sprite; see
[src/app/provider-icons/README.md](src/app/provider-icons/README.md).
