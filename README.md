# KatCPT _(katcpt)_

An AI chat app built on assistant-ui. Early stage: the interface is real, the model is mocked.

KatCPT is being built into a complete AI chat product. What works today is the interface:
a thread list sidebar, a message thread with streaming replies, and a composer that accepts
file attachments. Components come from the official
[assistant-ui](https://www.assistant-ui.com/) registry in its **Luma** style; the
convention is recorded in [CONTRIBUTING.md](CONTRIBUTING.md), and project behavior
lives in `src/app/`.

The model behind it is still a local mock that echoes your message back, so the whole
interface can be exercised without a backend or an API key.

The folder is named `KatCPT` and the npm package is `katcpt`, because npm package names
must be lowercase.

## Install

Requires Node.js 20.19+ or 22.12+.

```bash
git clone <repository-url>
cd KatCPT
npm install
```

## Usage

Start the dev server:

```bash
npm run dev
```

Open the URL it prints (usually `http://localhost:5173`), then:

```text
1. Type a message and press Enter — the mock model streams a reply.
2. Click + to attach an image or a text file, then send.
3. Click an image attachment to open the full-size preview.
4. Click New Thread in the sidebar to start a fresh conversation.
```

Other commands:

```bash
npm run build     # type-check and build to dist/
npm run preview   # serve the production build
npm run lint      # oxlint
npm run format    # prettier, project files only
```

## Status

Early. The chat interface is in place and works end to end against the mock model.

Not there yet: a real model behind the runtime, and thread persistence — conversations
live in memory, so reloading the page clears them.

## Contributing

Issues and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md)
first — it covers the project layout, the rule about not editing registry files by hand,
and the code style.

## License

[Apache-2.0](LICENSE) © 2026 soizoktantas
