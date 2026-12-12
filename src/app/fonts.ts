import type { Prefs } from "./user-data";

type Fonts = Prefs["fonts"];

/** Push the font stacks onto the root as CSS variables; inline style outranks
 *  the stylesheet tokens, and var() references resolve live. */
export const applyFonts = (fonts: Fonts): void => {
  const root = document.documentElement.style;
  for (const slot of ["sans", "mono", "serif", "latex"] as const)
    root.setProperty(`--font-${slot}`, fonts[slot]);
};
