/* Shared emoji segmentation. One emoji sequence is one glyph cluster, and it
   must render in its own element so the emoji font never joins a text run: a
   COLR emoji font inside a run makes WebKit paint the following text with the
   emoji's palette color (webkit.org/b/281739), which also strands that text on
   the previous theme color after a repaint. */

// Whole sequences: flags, pictographs with modifiers, ZWJ chains, keycaps.
const EMOJI =
  /(\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:\uFE0F|\u20E3|\u200D\p{Extended_Pictographic}|\p{Emoji_Modifier})*)/gu;

export type EmojiPart = { text: string; emoji: boolean };

/** Split text at emoji boundaries; the parts concatenate back to `text`. */
export const splitEmoji = (text: string): EmojiPart[] => {
  const parts: EmojiPart[] = [];
  let last = 0;
  for (const match of text.matchAll(EMOJI)) {
    const at = match.index ?? 0;
    if (at > last) parts.push({ text: text.slice(last, at), emoji: false });
    parts.push({ text: match[0], emoji: true });
    last = at + match[0].length;
  }
  if (!parts.length) return [{ text, emoji: false }];
  if (last < text.length) parts.push({ text: text.slice(last), emoji: false });
  return parts;
};
