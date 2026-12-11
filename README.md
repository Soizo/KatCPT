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

## Fonts

The default font stacks prefer a few optional local installs; without them
the stacks fall back to system fonts. Geist is bundled with the app, so it
needs no install. Install both Plangothic files (P1 and P2): the family is
split across two files.

| Font               | Used for                       | Source                                                                                                                                                                  |
| ------------------ | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Geist Variable     | Sans (bundled)                 | [vercel/geist-font](https://github.com/vercel/geist-font)                                                                                                               |
| Sarasa UI SC       | Sans, CJK                      | [be5invis/Sarasa-Gothic releases](https://github.com/be5invis/Sarasa-Gothic/releases)                                                                                   |
| Plangothic P1 / P2 | Sans, CJK extension ideographs | [Plangothic_Project releases](https://github.com/Fitzgerald-Porthmouth-Koenigsegg/Plangothic_Project/releases)                                                          |
| I.Ming             | Serif, KaTeX CJK fallback      | [ichitenfont/I.Ming releases](https://github.com/ichitenfont/I.Ming/releases)                                                                                           |
| Maple Mono NF CN   | Mono                           | [subframe7536/maple-font releases](https://github.com/subframe7536/maple-font/releases)                                                                                 |
| Twemoji (optional) | Emoji, set in preferences      | [iebb/emojifonts releases](https://github.com/iebb/emojifonts/releases) (`twemoji.ttf`); graphics from [jdecked/twemoji](https://github.com/jdecked/twemoji), CC BY 4.0 |

## License

[Apache-2.0](LICENSE) © 2026 soizoktantas.
