import type { Prefs } from "./user-data";
import { setEmojiMode } from "./emoji-mode";

type Fonts = Prefs["fonts"];

/** The family the platform itself ships for emoji. WebKit hands it every emoji
 *  glyph as soon as it appears anywhere in a family list, so a stack like
 *  `"Twemoji", "Apple Color Emoji"` renders Twemoji nowhere (WKWebView, macOS).
 *  The platform font still resolves as glyph fallback when it is left out. */
const systemEmojiFamily = (userAgent: string): string =>
  /Windows/i.test(userAgent)
    ? "segoe ui emoji"
    : /Macintosh|iPhone|iPad|iPod/i.test(userAgent)
      ? "apple color emoji"
      : "noto color emoji";

/** Font-family lists split at top-level commas; quoted names keep theirs. */
const families = (stack: string): string[] =>
  (stack.match(/"[^"]*"|'[^']*'|[^,]+/g) ?? [])
    .map((family) => family.trim())
    .filter(Boolean);

const familyName = (family: string): string =>
  family
    .replace(/^["']|["']$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** The CSS values `applyFonts` installs, per emoji mode. Twemoji renders
 *  images, so the emoji slot only backs missing-asset fallback characters and
 *  fields show the platform font through glyph fallback. System names the
 *  platform font directly. Custom keeps the legacy rules: the emoji slot
 *  loses the platform font when a custom family leads, since leaving it in
 *  would paint every emoji with it; a text field cannot hold a span per
 *  glyph, so its stack has to name the emoji font, and WebKit only uses an
 *  emoji family that leads the list; the platform font only leads while it is
 *  the emoji slot's first family, because its keycap digits would space out
 *  ordinary numbers. */
export const fontStacks = (
  fonts: Fonts,
  system: string,
): { emoji: string; field: string } => {
  const { mode, stack } = fonts.emoji;
  if (mode === "twemoji") return { emoji: system, field: fonts.sans };
  if (mode === "system")
    return { emoji: system, field: `${fonts.sans}, ${system}` };
  const list = families(stack);
  const systemName = familyName(system);
  const first = list[0];
  const custom = !!first && familyName(first) !== systemName;
  const emoji = list.filter(
    (family, index) => index === 0 || familyName(family) !== systemName,
  );
  const emojiStack = emoji.join(", ") || stack;
  return {
    emoji: emojiStack,
    field: !first
      ? fonts.sans
      : custom
        ? `${first}, ${fonts.sans}`
        : `${fonts.sans}, ${emojiStack}`,
  };
};

/** Push the font stacks onto the root as CSS variables; inline style outranks
 *  the stylesheet tokens, and var() references resolve live. The emoji mode
 *  rides along so render points and the theme-change field repaint know it. */
export const applyFonts = (fonts: Fonts): void => {
  const stacks = fontStacks(fonts, systemEmojiFamily(navigator.userAgent));
  const root = document.documentElement.style;
  for (const slot of ["sans", "mono", "serif", "latex"] as const)
    root.setProperty(`--font-${slot}`, fonts[slot]);
  root.setProperty("--font-emoji", stacks.emoji);
  root.setProperty("--font-field", stacks.field);
  document.documentElement.dataset.emojiMode = fonts.emoji.mode;
  setEmojiMode(fonts.emoji.mode);
};
