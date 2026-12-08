/* Shared emoji segmentation. One emoji sequence is one glyph cluster, and it
   must render in its own element so the emoji font never joins a text run: a
   COLR emoji font inside a run makes WebKit paint the following text with the
   emoji's palette color (webkit.org/b/281739), which also strands that text on
   the previous theme color after a repaint. */

import emojiRegex from "emoji-regex";

/* RGI sequences generated from Unicode's emoji-test.txt, so keycaps, tag
   flags, ZWJ chains and modifiers come from the data instead of a hand-built
   range that drifts between Unicode releases. */
const EMOJI = emojiRegex();

/* A text-presentation symbol (©, ™, ☺) is only an emoji, and so only belongs
   in the emoji font, when its sequence asks for emoji presentation. */
const EMOJI_PRESENTATION = /^\p{Emoji_Presentation}/u;
const PRESENTATION_MARK =
  /[\uFE0F\u20E3\u200D]|\p{Emoji_Modifier}|[\u{E0020}-\u{E007F}]/u;

const rendersAsEmoji = (sequence: string) =>
  EMOJI_PRESENTATION.test(sequence) || PRESENTATION_MARK.test(sequence);

export type EmojiPart = { text: string; emoji: boolean };

/** Split text at emoji boundaries; the parts concatenate back to `text`. */
export const splitEmoji = (text: string): EmojiPart[] => {
  const parts: EmojiPart[] = [];
  let last = 0;
  for (const match of text.matchAll(EMOJI)) {
    const sequence = match[0];
    if (!rendersAsEmoji(sequence)) continue;
    const at = match.index ?? 0;
    if (at > last) parts.push({ text: text.slice(last, at), emoji: false });
    parts.push({ text: sequence, emoji: true });
    last = at + sequence.length;
  }
  if (!parts.length) return [{ text, emoji: false }];
  if (last < text.length) parts.push({ text: text.slice(last), emoji: false });
  return parts;
};
