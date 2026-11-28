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
(no routes); only the left-nav selection is local state.

## Copy

A title plus its control is usually the whole row. Description lines are
omitted unless they carry information the title cannot; most of the time they
are unnecessary. App copy resolves through the i18n layer (English only today);
locale names in the picker stay in their own language.

## Project overrides

Registry files are never restyled by hand. Project looks live in
`src/app/overrides.css`, imported after `index.css` so it wins by order:

- Selected text inverts the theme tokens (`::selection` uses `foreground` as
  background and `background` as text): black-on-white in light mode,
  white-on-black in dark mode.
- The inline session rename input reads as ghost text — transparent fill,
  border, and ring — and fills the width of the title or list row it replaces,
  so the text keeps the same room and position; a placeholder carries the
  fallback name.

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
