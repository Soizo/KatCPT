<p align="center">
  <img src="public/favicon.png" width="96" height="96" alt="KatCPT icon">
</p>

<h1 align="center">KatCPT</h1>

<p align="center">KatCPT is a Kat where you can Chat, Plan and Tackle shit.</p>

KatCPT is a desktop AI chat app built with [Tauri](https://tauri.app/) and
[assistant-ui](https://www.assistant-ui.com/). Conversations are plain files on
your Mac, provider keys live in an encrypted store unlocked by the OS keychain,
and models can use web search, workspace files and an offline Python sandbox
(numpy, matplotlib and sympy included). Preferences → Connect adds optional
read-only connectors for GitHub (via `gh`), an IMAP/JMAP mailbox (via
`himalaya`) and Gmail (via Google's `gwscli`); each stays off until connected.

## Download

Packaged macOS builds are on
[Releases](https://github.com/soizo/KatCPT/releases). Published DMGs are
unsigned and not notarized, so macOS Gatekeeper blocks an ordinary first
double-click. Right-click KatCPT.app and choose **Open** the first time, or run:

```bash
xattr -dr com.apple.quarantine /Applications/KatCPT.app
```

KatCPT currently supports macOS only. On first launch, open Preferences →
Models, add a provider and its API key, then pick a model in a chat. The Demo
provider is available only in development builds.

## Run from source

Requirements: macOS, Node.js `^20.19.0` or `>=22.12.0`, Rust 1.90+, and the
[Tauri macOS prerequisites](https://tauri.app/start/prerequisites/).

```bash
git clone https://github.com/soizo/KatCPT.git
cd KatCPT
npm install
npm run tauri dev
```

`npm install` downloads the optional Pyodide wheels and verifies their SHA-256
against Pyodide's lock file, so Python packages do not need a CDN at runtime.
Build an unsigned local DMG with:

```bash
npm run tauri build
```

The DMG is written under `src-tauri/target/release/bundle/dmg/`.

## Profiles

A Profile is an independent workspace with its own providers and API keys,
agents, search settings, appearance and chats. The Profile menu at the bottom
of the sidebar (next to Settings) switches only the current window, so Work
and Personal can stay open side by side; new chat windows inherit the
Profile of the window that opened them. **Manage Profiles…** in that menu (or
Settings → Profiles) creates, renames or deletes Profiles. Deleting a Profile
moves it to Trash with API keys kept unless you check **Also delete API keys**;
**Restore** brings its chats and keys back working, and permanent deletion
from Trash removes its remaining keys. A Profile's appearance (theme, fonts,
language, shortcuts) can optionally follow another Profile.

## Data and backups

Release data lives in
`~/Library/Application Support/com.katcpt.desktop/`; development runs use
`com.katcpt.desktop.dev` and never share release data. Use Preferences → Data →
Reveal to open the exact folder in Finder.

Provider, search, connector and voice secrets (including GitHub tokens, Mail
passwords and Gmail OAuth tokens) are not written to `user-data.yaml` or
session transcripts. The encrypted `secrets.enc` map is unlocked by a master
key stored in the macOS keychain, and documents hold only key references.

**Export User Data** writes one portable YAML containing settings and session
transcripts. It does **not** include session `workspace/` files or API keys.

To restore a backup into a clean data directory:

1. Quit KatCPT completely.
2. Rename the current data folder to something safe, for example
   `com.katcpt.desktop.before-restore` (this keeps the old data intact).
3. Create a new `com.katcpt.desktop` folder and copy your exported YAML into it
   as `user-data.yaml`.
4. Launch KatCPT. Embedded session transcripts are migrated into session
   folders before the YAML is rewritten.
5. Re-enter API keys on a different Mac or if the original keychain entries are
   no longer available.

## Fonts

The default font stacks prefer a few optional local installs; without them the
stacks fall back to system fonts. Geist and Twemoji Clean are bundled with the
app, so they need no install. Install both Plangothic files (P1 and P2): the
family is split across two files.

| Font               | Used for                       | Source                                                                                                                                        |
| ------------------ | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Geist Variable     | Sans (bundled)                 | [vercel/geist-font](https://github.com/vercel/geist-font)                                                                                     |
| Sarasa UI SC       | Sans, CJK                      | [be5invis/Sarasa-Gothic releases](https://github.com/be5invis/Sarasa-Gothic/releases)                                                         |
| Plangothic P1 / P2 | Sans, CJK extension ideographs | [Plangothic_Project releases](https://github.com/Fitzgerald-Porthmouth-Koenigsegg/Plangothic_Project/releases)                                |
| I.Ming             | Serif, KaTeX CJK fallback      | [ichitenfont/I.Ming releases](https://github.com/ichitenfont/I.Ming/releases)                                                                 |
| Maple Mono NF CN   | Mono                           | [subframe7536/maple-font releases](https://github.com/subframe7536/maple-font/releases)                                                       |
| Twemoji Clean      | Emoji (bundled)                | [soizo/twemoji-fonts](https://github.com/soizo/twemoji-fonts); graphics from [jdecked/twemoji](https://github.com/jdecked/twemoji), CC BY 4.0 |

## License

[Apache-2.0](LICENSE) © 2026 soizoktantas. Third-party license notices for
bundled fonts, emoji artwork and runtime packages are available in the app's
About page.
