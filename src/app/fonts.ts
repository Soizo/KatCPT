import type { Prefs } from "./user-data";

type Fonts = Prefs["fonts"];

/** The emoji family leads every stack: WKWebView hands FE0F sequences to the
 *  platform emoji font unless an author emoji family comes first
 *  (webkit.org/b/258877). Twemoji Clean's cmap has no digits and no
 *  text-default symbols, so leading it never touches ordinary text. */
const EMOJI_LEAD = '"Twemoji Clean", ';

/** Push the font stacks onto the root as CSS variables; inline style outranks
 *  the stylesheet tokens, and var() references resolve live. The emoji mode
 *  rides on the root dataset so theme-init can repaint COLR text runs after a
 *  theme change. Stored stacks stay untouched: the lead is applied here. */
export const applyFonts = (fonts: Fonts): void => {
  const root = document.documentElement.style;
  const lead = fonts.emoji === "twemoji" ? EMOJI_LEAD : "";
  for (const slot of ["sans", "mono", "serif", "latex"] as const)
    root.setProperty(`--font-${slot}`, lead + fonts[slot]);
  document.documentElement.dataset.emojiMode = fonts.emoji;
};
