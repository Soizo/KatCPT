# Design

Read this before any task; it governs anything the person sees and wins on
visual decisions. Workflow lives in [CONTRIBUTING.md](CONTRIBUTING.md), binding
rules in [AGENTS.md](AGENTS.md).

## Where the style comes from

KatCPT's interface follows the **Luma** flavor of the assistant-ui registry.
`components.json` pins `"style": "base-luma"`. Elements install from the
assistant-ui registry, base ui components from the shadcn registry in the same
style. Specimens: <https://www.assistant-ui.com/design/components/>. New
components stay on the same style; mixing flavors breaks the shared tokens.

## Surfaces and tokens

The neutral sRGB palette lives in `src/index.css` (registry-owned). Shared
surface tokens live in `surfaces.tsx` and are the first place to look when
styling anything: `paper` / `floating` for cards and popovers, `field` /
`fieldInteractive` for inputs and quiet fills, `ghostButton` and `inkButton`
for controls, `mono` for micro-labels, `pressable` for the shared press feel.
Hover and active states use foreground opacity, not separate hues. Surfaces
round at `xl` and up; pills and avatars are `full`.

## Typography

Typography comes from the five user font slots: sans is the base UI and prose,
mono is identifiers, code and mono labels, serif is the welcome text and CJK
inside math, latex is KaTeX, and emoji is split onto its own spans. `applyFonts`
writes the slots onto the root; the Tailwind font tokens stay non-inline so
`font-sans` and `font-mono` read those runtime variables. Row text is 14px;
sidebar group labels are 12px.

## Theme

Dark mode is class-based (`.dark`). `public/theme-init.js` owns the class
toggle: it follows the OS until the app announces a pinned theme through a
`katcpt:theme` event, dispatched by `main.tsx` before the first render; the
script reads no storage. `color-scheme` is declared per theme so Shiki's
`light-dark()` code colors switch with it.

## Page composition

The chat shell is the registry threadlist sidebar plus `Thread`. The
preferences window is separate: its nav is its own component mirroring the
registry grouped-sidebar verbatim, and its detail pane follows one hierarchy:
sidebar group → page → section → control. The shared header carries the page
path as buttons, one per segment, joined by `>`; a subpage appends its name as
another path button, and the parent segment navigates back, while the current
segment keeps `aria-current` with no action and no tab stop. Form sections are
`FieldSet` with a `FieldLegend`
over `Field` rows; content lists are `ItemGroup`/`Item`. Settings pages use
horizontal `Field` rows, the `ChoicePicker` dropdown for enumerated choices, and
`InputGroup` when a button sits inside an input. The stock `Select` is not used.
Rows stay close to one line; only multi-line editors and long lists grow the
page. The view opens in its own window — one page, no routes. Dialogs appear only as destructive confirmations. KatCPT is
Tauri-only: no browser target, no browser fallback.

## Vanilla controls

Strict: every interactive element is a stock registry component with stock
variants and states. Project code composes them; it never invents controls,
custom state swaps, or DOM-event hacks. Patterns the registry does not ship use
the ecosystem-standard implementation as documented (sortable lists: dnd-kit).
Destructive actions turn red on hover and confirm in a stock `AlertDialog` that
states what will be lost — counts and bytes — before anything irreversible.

## Window chrome

The window is one clipped surface: `html, body` never scroll or rubber-band.
The macOS traffic lights are the real native buttons (Tauri overlay title bar),
never redrawn in DOM; an empty reserved slot makes room for them before the
first control of whichever header owns the top-left. Native full screen is off
for every window — no `FullScreenPrimary`, `FullScreenNone` set — so the green
button only zooms and the app always stays windowed. Every top strip drags the
window (interactive controls and the rename title are exempt) and shares one
height token, `--aui-header-height` in `overrides.css`, with the traffic-light
position tuned to that band. Exact pixel values live in code and config.

## Copy

A title plus its control is the whole row. Settings rows never add a second
description line; only error lines may sit below a row. No hints: unless the
person explicitly asks, never add helper text, captions or explanatory prose
under a control. Examples belong in placeholders. Sidebar group labels stay
lowercase mono; page titles, section legends, control labels and actions use
Title Case (`System Prompt`, `Add Provider`); sentences and placeholders keep
sentence case. The domain vocabulary is session (a conversation) and
preferences (the settings view); "thread" survives only at the assistant-ui
boundary — library APIs, registry component names and their data-slots. Fixed
product names, keys and paths stay literal; locale names stay in their own
language.

## Markdown

Rendered markdown obeys Luma: shared tokens, never browser-default controls.
GFM task boxes use the official Luma `Checkbox`; images get rounded corners and
a token edge; strikethrough is muted. Tables keep the Luma grid: narrower
tables fill the prose column and wrap, while four or more columns take their
natural width, capped to a readable measure, and scroll sideways inside the
message.
Mermaid renders through the registry `beautiful-mermaid` element, themed from
the same variables.

## Project overrides

Project looks live in `src/app/overrides.css`, imported after `index.css`:
inverted `::selection`, the ghost-text inline rename, the shared header height
token and the clipped document surface. Behavior overrides belong in
`src/app/` wrappers and props, not in registry copies.

## Motion

One easing curve everywhere (the `pressable` token), 300ms for the sidebar,
150–200ms for controls, a slight scale on press. Every animation carries a
`motion-reduce` fallback.

## Inspectability

Every structural node carries `data-slot="aui_<component>-<part>"` (app layer:
`aui_app-*`). Semantic tags where natural: `<header>`, `<nav>`, `<main>`.

## Product rules

Decisions recorded so they are not re-litigated: mode belongs to a run, not a
session; renaming a session materializes it before its first message; the last
active session of an agent reopens on launch, and each chat window owns its
agent. Picking an agent another window already shows focuses that window;
otherwise the current window switches. Preferences → Agent Edit follows the
most recently focused chat window, and falls back to the next open window when
that one closes. A user turn's normal Edit is plain text plus attachment tiles
and at most one command chip; the raw source lives in More → Edit as raw XML.
Text attachments ride as text on every chat model, while images follow the
model's vision capability; SVG previews as an image and is rasterized only for
the request. Storage mechanics live in
[docs/architecture.md](docs/architecture.md), sequencing in
[ROADMAP.md](ROADMAP.md).

## Landmines

- Keep the emoji font out of `html` and `.aui-md`; keep the palette sRGB. A
  COLR glyph makes WebKit paint the text after it with the emoji palette, and
  `oklch()` colours bleed. In the emoji slot the platform family must not
  follow a custom one: WebKit then paints every emoji with the platform font.
- Resolve KaTeX to one version across `rehype-katex`, `remark-math` and the
  stylesheet; a nested copy leaves scripts at full size.
- Re-apply the documented i18n and emoji edits after a registry install; the
  files are listed in [docs/ui.md](docs/ui.md).
- Keep the pinned "KatCPT Dev" signing identity for dev builds; an ad-hoc
  signature asks for keychain access again after every rebuild.
