# Design

KatCPT's interface follows the **Luma** flavor of the assistant-ui registry.
This file records the visual system; workflow and layout live in
[CONTRIBUTING.md](CONTRIBUTING.md), agent rules in [AGENTS.md](AGENTS.md).

## Where the style comes from

`components.json` pins `"style": "base-luma"`. Elements install from the
assistant-ui registry (`https://r.assistant-ui.com/styles/{style}/{name}.json`),
base ui components from the shadcn registry in the same style
(`npx shadcn add <name>`). The design specimens are published at
<https://www.assistant-ui.com/design/components/>. New components stay on the
same style; mixing flavors breaks the shared tokens.

## Surfaces and tokens

The neutral oklch palette lives in `src/index.css` (registry-owned). Shared
surface tokens live in `src/components/assistant-ui/elements/surfaces.tsx` and
are the first place to look when styling anything: `paper` / `floating` for
cards and popovers (`border-border/60`, `dark:bg-popover`), `field` /
`fieldInteractive` for inputs and quiet fills (`bg-foreground/[0.04]`, dark
`0.06`), `ghostButton` and `inkButton` for controls, `mono` for micro-labels,
`pressable` for the shared press feel. Hover and active states use foreground
opacity (`foreground/60…90`), not separate hues. Surfaces round at `xl` and up;
pills and avatars are `full`.

Typography is Geist Variable. Micro-labels are `font-mono text-[11px]
tracking-tight` in lowercase (the elements convention); row text is 13px with
`text-xs` muted detail lines. The design-component dropdown labels use the
uppercase variant of the same mono face.

## Theme

Dark mode is class-based (`.dark`). The inline script in `index.html` owns the
class toggle: it follows the OS until the app announces a pinned light or dark
chosen in the preferences Theme tabs through a `katcpt:theme` event, so the toggle
logic lives in one place. `main.tsx` dispatches that event with the stored
theme before the first render; the script itself reads no storage.
`color-scheme` is declared per theme so Shiki's `light-dark()` code colors
switch with it.

## Page composition

The chat shell is the registry sidebar plus `Thread`. The preferences view composes
official shadcn Luma parts only: a static `Sidebar` (`collapsible="none"`) as the
left option list, its `SidebarGroupLabel` as the small group dividers (mono
token), and `SidebarInset` holding `Item` rows (`variant="outline"`) with the
shadcn `Switch` and the assistant-ui `Tabs` theme picker in `ItemActions`.
The app is a single page: the preferences view swaps in over the chat in place
(no routes); only the left-nav selection is local state. The preferences view
keeps its original look — left option nav plus item rows — and is never a
dialog. KatCPT is Tauri-only: there is no browser target and no browser
fallback message.

## Window chrome

The window is one clipped surface: `html, body` never scroll or rubber-band.
The macOS traffic lights are the real native buttons (`titleBarStyle:
"Overlay"`, `hiddenTitle`, `trafficLightPosition` in `tauri.conf.json`), never
redrawn in DOM. An empty reserved slot (`TrafficLightRegion`) makes room for
them before the first control of whichever header owns the top-left: the agent
selector with the sidebar shown, the sidebar trigger with it hidden, the back
button in preferences. The slot width and the header row gaps are user-tunable
knobs, not layout constants to re-derive.

Every top strip drags the window (`data-tauri-drag-region="deep"`); buttons,
inputs and links are skipped automatically, and the rename title is exempted
explicitly so double-click rename keeps working.

All top strips — `sidebar-header`, `aui_app-toolbar`, `aui_preferences-header`
— share one height, `--aui-header-height` (3.25rem) in `overrides.css`, with
controls vertically centered. The traffic-light position is tuned to that
band. Height lives in the token only: never set per-component header heights,
and never let one strip drift from the others.

## Copy

A title plus its control is usually the whole row. Description lines are
omitted unless they carry information the title cannot; most of the time they
are unnecessary. App copy resolves through the i18n layer (English only today);
locale names in the picker stay in their own language.

Every visible word goes through i18n, including the maintained registry copies
(listed in CONTRIBUTING.md). Fixed product names (models, providers), keys and
file paths are not translatable and stay literal. The domain vocabulary is
session (a conversation) and preferences (the settings view); "thread" survives
only at the assistant-ui boundary — library APIs, registry component names and
their data-slots — and is translated in `session-storage.ts`.

## Markdown

Rendered markdown obeys Luma like everything else: shared tokens for fills,
borders and text, never browser-default controls. GFM task boxes use the
official Luma `Checkbox` and task rows drop their list marker; images get
`rounded-xl` plus a `border-border/60` edge and a max width; strikethrough is
muted. Mermaid renders through the registry `beautiful-mermaid` element, which
colors from theme variables so diagrams follow light/dark automatically, with
a zoom overlay and a streaming skeleton.

## Project overrides

Registry files are never restyled by hand. Project looks live in
`src/app/overrides.css`, imported after `index.css` so it wins by order:

- Selected text inverts the theme tokens (`::selection` uses `foreground` as
  background and `background` as text): black-on-white in light mode,
  white-on-black in dark mode.
- The inline session rename input reads as ghost text — transparent fill,
  border, and ring — and fills the width of the title or list row it replaces,
  so the text keeps the same room and position; a placeholder carries the
  fallback name. Double-click on the toolbar title or a list row starts it.
- The shared header height token and the clipped document surface (see Window
  chrome).

Behavior overrides belong in `src/app/` wrappers and props, not in registry
copies.

## Motion

One easing curve everywhere: `cubic-bezier(0.23, 1, 0.32, 1)` (the `pressable`
token), 300ms for the sidebar, 150–200ms for controls, `active:scale-[0.96]` on
pressables. Every animation carries a `motion-reduce` fallback.

## Inspectability

Every structural node carries `data-slot="aui_<component>-<part>"` (app layer:
`aui_app-*`), so any element can be named and found in DevTools. Semantic tags
where natural: the toolbar and preferences header are `<header>`, the session list
is `<nav>`, the chat pane is `<main>`.

## Product rules

Design decisions that shape behavior, recorded so they are not re-litigated:
sessions are not settings — preferences live in one hand-editable YAML file,
while each session owns a folder with a globally unique id and an append-only
JSONL transcript (the format agent CLIs use); a settled message appends, never
rewrites. Mode belongs to a run, not to a session: one conversation can mix
chat and work turns. Credentials and other sensitive values are never
plaintext on disk — the document holds references, the secrets belong to the
OS keychain. Renaming a session materializes it even before its first message.
The last active session of an agent reopens on launch, and switching agents
swaps the session set. Storage mechanics live in CONTRIBUTING.md, sequencing
in ROADMAP.md.
