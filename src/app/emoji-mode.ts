/** The active emoji rendering mode, owned by the font prefs and pushed here
 *  by applyFonts before paint. Render points subscribe so a settings change
 *  re-renders them: "twemoji" paints bundled SVG images, "system" and "font"
 *  keep characters in the platform or the user's emoji font. */

export type EmojiMode = "twemoji" | "system" | "font";

let mode: EmojiMode = "twemoji";
const listeners = new Set<() => void>();

export const getEmojiMode = (): EmojiMode => mode;

export const setEmojiMode = (next: EmojiMode): void => {
  if (next === mode) return;
  mode = next;
  for (const listener of listeners) listener();
};

export const subscribeEmojiMode = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
