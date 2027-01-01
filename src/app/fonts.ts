import type { Prefs } from "./user-data";

type Fonts = Prefs["fonts"];

/** The emoji family leads every stack: WKWebView hands FE0F sequences to the
 *  platform emoji font unless an author emoji family comes first
 *  (webkit.org/b/258877). Twemoji Clean's cmap has no digits and no text-font
 *  default symbols, so leading it never touches ordinary text. */
const EMOJI_LEAD = '"Twemoji Clean", ';

/** WebKit expands CSS system UI font keywords into platform font specifications
 *  whose cascade ranges pass its cluster check (base and FE0F both found in
 *  cmap 4/12) and claim FE0F/ZWJ sequences for Apple Color Emoji — even ❤️ falls
 *  back inside a `ui-monospace` stack. Generic families (`monospace`, `serif`,
 *  `sans-serif`) and named fonts do not, so they are kept for text fallback. */
const SYSTEM_UI_FAMILIES = new Set([
  "system-ui",
  "-apple-system",
  "blinkmacsystemfont",
  "ui-sans-serif",
  "ui-serif",
  "ui-monospace",
  "ui-rounded",
]);

const stripSystemUiFamilies = (stack: string): string => {
  const kept = stack
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => {
      const name = part.replace(/^(["'])(.*)\1$/, "$2").toLowerCase();
      return !SYSTEM_UI_FAMILIES.has(name);
    });
  return kept.length > 0 ? kept.join(", ") : "sans-serif";
};

/** Push the font stacks onto the root as CSS variables; inline style outranks
 *  the stylesheet tokens, and var() references resolve live. Twemoji mode leads
 *  with the emoji family and drops system UI keywords from the stack; system
 *  mode leaves the stack verbatim. Stored stacks stay untouched in both modes. */
export const applyFonts = (fonts: Fonts): void => {
  const root = document.documentElement.style;
  const lead = fonts.emoji === "twemoji" ? EMOJI_LEAD : "";
  for (const slot of ["sans", "mono", "serif", "latex"] as const) {
    const stack =
      fonts.emoji === "twemoji"
        ? stripSystemUiFamilies(fonts[slot])
        : fonts[slot];
    root.setProperty(`--font-${slot}`, lead + stack);
  }
};
