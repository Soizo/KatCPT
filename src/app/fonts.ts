import type { Prefs } from "./user-data";

/** Push the four font stacks onto the root as CSS variables; inline style
 * outranks the stylesheet tokens, and var() references resolve live. */
export const applyFonts = (fonts: Prefs["fonts"]): void => {
  for (const [slot, stack] of Object.entries(fonts))
    document.documentElement.style.setProperty(`--font-${slot}`, stack);
};
