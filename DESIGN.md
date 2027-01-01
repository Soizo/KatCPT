# Design

Read before any task; governs anything the person sees and wins on visual
decisions. Binding rules and commands live in [AGENTS.md](AGENTS.md).

## Style source

Luma flavor of the assistant-ui registry; `components.json` pins `"base-luma"`.
Elements install from assistant-ui, base components from shadcn in the same
style. New components stay on Luma; mixing flavors breaks shared tokens.
Specimens: <https://www.assistant-ui.com/design/components/>.

## Surfaces and tokens

Neutral sRGB palette in `src/index.css` (registry-owned). Shared surface tokens
in `surfaces.tsx` are the first place to look: `paper`/`floating` (cards,
popovers), `field`/`fieldInteractive` (inputs, quiet fills), `ghostButton`/
`inkButton` (controls), `mono` (micro-labels), `pressable` (shared press feel).
Hover/active use foreground opacity, not separate hues. Surfaces round at `xl`
and up; pills and avatars `full`.

## Typography

Four user font slots: sans (UI/prose), mono (identifiers/code/labels), serif
(welcome text, CJK in math), latex (KaTeX). `applyFonts` writes slots to the
root; Tailwind font tokens stay non-inline so `font-sans`/`font-mono` read
runtime variables. Row text 14px; sidebar group labels 12px.

## Emoji

Emoji render in the bundled Twemoji Clean color font by default; Preferences
→ Fonts switches to the platform font. In twemoji mode the family leads the
four runtime stacks and system UI font keywords (`ui-monospace`, `system-ui`,
etc.) are dropped from the applied stacks (stored prefs and `system` mode
untouched, generic families kept), so prose, chrome and every input field
share one rendering. The font's cmap omits digits and text-font-default
symbols (bare ❤, ↔ stay in the text font, while their FE0F forms render
Twemoji); supplementary text-default emoji that macOS renders as color emoji
even when bare (like 🏳, 🕯) stay directly mapped so their FE0F/ZWJ forms
(`🏳️‍🌈`, `🏳️‍⚧️`, `🕯️`) also render Twemoji rather than Apple Color Emoji. An
sbix bitmap strike keeps theme and selection repaints clean on WebKit, where
COLR layers leave stale text colors. Mechanics and landmines in
[docs/ui.md](docs/ui.md).

## Theme

Dark mode class-based (`.dark`). `public/theme-init.js` owns the toggle: follows
the OS until a pinned theme arrives via `katcpt:theme` (dispatched by `main.tsx`
before first render); reads no storage. `color-scheme` declared per theme so
Shiki `light-dark()` switches.

## Page composition

Chat shell = registry threadlist sidebar + `Thread`. Preferences is a separate
window: nav mirrors the registry grouped-sidebar; detail hierarchy is sidebar
group → page → section → control. The shared header carries the page path as
buttons joined by `>`; a subpage appends its name. Every segment is a button
even when the path has only one item: the parent segment navigates back, the
current segment is a disabled button keeping `aria-current` with no action or
tab stop. Only the `>` separators are not buttons. Form
sections are `FieldSet` + `FieldLegend` over `Field` rows; content lists
`ItemGroup`/`Item`. Settings use horizontal `Field` rows, `ChoicePicker` for
enumerated choices, `InputGroup` when a button sits inside an input. The stock
`Select` is not used. Rows stay near one line; only multi-line editors and long
lists grow the page. One page, no routes. Dialogs only as destructive
confirmations. Tauri-only: no browser target or fallback.

Global preferences rules: a single setting is always a horizontal `Field` row;
form sections group their rows inside ONE section card (`PreferencesSection`
with `card` — a single `rounded-2xl border-border/60 p-4` container per section,
never a box per single row and never cards nested inside cards), while
repeatable entity lists (`Item` cards) stay ungrouped outside it. Section master
switches sit in `PreferencesSection` legend
`action` (`Switch size="sm"`), not a duplicate body row. Buttons rank by
emphasis — primary `default`, secondary `outline`, text/help `ghost` — and never
repeat the row label. Paired short inputs share one row under one label
(e.g. `Symbol` left/right inputs with `aria-label`s); a button belonging to an
input sits inside its `InputGroup`. Standalone copyable text values (version
numbers) use `CopyTextButton` (click the value text itself, brief `✓`, no
tooltip bubble); a copy action inside an `InputGroup` addon instead uses a
stock `InputGroupButton` with a `Copy` icon that swaps to `Check`, never
`CopyTextButton`. List row actions order
`EnabledSwitch` (`preferences-section.tsx`, explicit label) → Edit → Remove (or
`⋯`), always at full icon contrast (never opacity-dimmed). Followed appearance
locks only `APPEARANCE_FIELDS` and explains itself with the approved
`appearanceFollow` `SettingHelp`.

## Vanilla controls

Every interactive element is a stock registry component with stock variants and
states; project code composes, never invents controls, custom state swaps or
DOM-event hacks. Patterns the registry lacks use the ecosystem standard
(sortable lists: dnd-kit). Destructive actions turn red on hover and confirm in
a stock `AlertDialog` stating counts/bytes before anything irreversible —
except session delete, which is immediate by decision.

## Window chrome

One clipped surface: `html`/`body` never scroll or rubber-band. macOS traffic
lights are real native buttons (Tauri overlay title bar), never redrawn in DOM;
an empty reserved slot makes room before the first top-left control. Native
full screen is off for every window (`FullScreenNone`) so the green button only
zooms. Every top strip drags the window (interactive controls and the rename
title exempt) and shares `--aui-header-height` in `overrides.css`, traffic
lights tuned to that band. Exact pixels live in code/config.

## Copy

A title plus its control is the whole row; settings rows add a second
description line only through the explicitly approved `SettingHelp` `helpKey`
whitelist (error lines may also sit below). Examples belong in placeholders.
Sidebar group labels lowercase mono; page titles, legends, labels and actions
Title Case; sentences and placeholders sentence case. Domain vocabulary:
session (a conversation), preferences (the settings view); "thread" survives
only at the assistant-ui boundary. Fixed product names, keys and paths stay
literal; locale names stay in their own language.

## Clipboard

Selection copy writes plain text only: an app-level `copy` interceptor in
`window-effects.ts` puts `text/plain` on the pasteboard so rendered prose never
carries `text/html`. Copy buttons already write plain text. Paste stays plain
text everywhere except the composer's image/attachment paste. Inside the
Lexical composer the editor's own critical-priority copy/cut handler writes
node-based plain text (command tokens included) and the document interceptor
stands down on the prevented event. A select-all copy carries the conversation,
never the chrome around it. Text selection is a whitelist: `body` sets
`user-select: none` so UI chrome is unselectable by default; message `.aui-md`,
user bubble text, spoken text, `input`/`textarea`/`contenteditable`, error
details and explicit `.select-text` opt in, with carve-outs for buttons, code
headers, markers, KaTeX, reasoning and quote cards in `overrides.css`. Add
`select-text` to new copy-worthy content rather than blacklist selectors.

## Markdown

Rendered markdown obeys Luma: shared tokens, never browser-default controls.
GFM task boxes use the Luma `Checkbox`; images rounded with a token edge;
strikethrough muted. Tables keep the Luma grid: narrower tables fill the prose
column and wrap; four or more columns take their natural width capped to a
readable measure and scroll sideways. Mermaid renders through the registry
`beautiful-mermaid`, themed from the same variables.

## Overrides

Project looks live in `src/app/overrides.css` (after `index.css`): inverted
`::selection`, ghost-text inline rename, the shared header height token, the
clipped document surface, user-select guards, quiet-row opacity, sidebar scroll
pinning and the user-message grid gutter. New behavior overrides belong in
`src/app/` wrappers and props; the only registry-file exceptions are the
explicit maintained entries in [docs/ui.md](docs/ui.md).

## Motion

Two intentional curves: `pressable` `cubic-bezier(0.23,1,0.32,1)` for
press/opacity (150–200ms controls, 300ms sidebar), and collapsible
`cubic-bezier(0.32,0.72,0,1)` for expand/height (200ms). A slight scale on
press. Every animation carries a `motion-reduce` fallback. Registry elements
keep their upstream motion except chat message bubbles, chat fold panels and
model selector popovers, which open/close instantly (mechanics in
[docs/ui.md](docs/ui.md)).

## Inspectability

Every structural node carries `data-slot="aui_<component>-<part>"`, app-layer
nodes included (e.g. `aui_preferences-nav`); only the chat shell's own chrome
uses the `aui_app-*` component name. Semantic tags where natural: `<header>`,
`<nav>`, `<main>`.

## Product rules (current conclusions)

Omitting earlier turns is a one-send choice carried in runConfig, never a
session flag. Renaming a session materializes it before
its first message. The last active session of an agent reopens on launch; each
chat window owns its agent. Picking an agent always switches the current
window. Agent Edit targets an explicit agent selected in Preferences. A user
turn's normal Edit is plain text + quote chip (selection/context-menu Quote
writes into the open edit composer, not the bottom composer) + attachment
tiles + at most one command chip; raw source lives in More → Edit as raw XML. Text attachments ride as text on
every chat model; images follow vision capability; SVG previews as an image and
is rasterized only for the request. Message images (native image/file parts and
markdown images) render at natural pixel size capped to the column width, never
upscaled; attachment tiles stay thumbnails and click zooms to full size.
Session delete is immediate. Storage
mechanics in [docs/architecture.md](docs/architecture.md).
Agents → More menu moves an agent (whole folder and chats, original id, source
keeps one agent) or copies it (fresh id, no sessions, inline target
`ChoicePicker`, no dialog). Model/Search/TTS/Connect credential rows carry a quiet trailing `Copy to
Profile` icon menu (`GiftCredentialMenu`) inside the existing key InputGroup
addon or action row — hidden when no source secret or no other Profile — listing
other Profiles with `New`/`Replace`/`Incompatible` hints and keeping the source
key; `AlertDialog` only to confirm replacing a target key/endpoint. Profile rows
`Set as Default` for cold start only. Composing IME Enter never submits rows.

## Landmines (rule + reason)

- Keep the palette sRGB (docs/ui.md, index.css edits).
- Resolve KaTeX to one version across `rehype-katex`, `remark-math` and the
  stylesheet; a nested copy leaves scripts at full size.
- Re-apply the documented i18n edits after a registry install (files listed in
  [docs/ui.md](docs/ui.md)).
- Keep the pinned "KatCPT Dev" signing identity for dev builds; an ad-hoc
  signature asks for keychain access again after every rebuild.
- `button.tsx` secondary hover uses `color-mix(in oklch)`; registry-owned, so
  switch it to sRGB at the next registry install rather than hand-editing.
