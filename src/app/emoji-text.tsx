import { Fragment, useSyncExternalStore } from "react";
import { splitEmoji } from "./emoji";
import { getEmojiMode, subscribeEmojiMode } from "./emoji-mode";
import { EmojiImage } from "./emoji-image";

/** Plain text with every emoji in its own element: a bundled Twemoji image in
 *  Twemoji mode, otherwise a span so the emoji font slot (`.aui-emoji`) never
 *  shares a text run with the surrounding prose. Markdown gets the same
 *  treatment from `rehypeEmoji`. */
export const EmojiText = ({ text }: { text: string }) => {
  const mode = useSyncExternalStore(subscribeEmojiMode, getEmojiMode);
  return (
    <>
      {splitEmoji(text).map((part, index) =>
        part.emoji ? (
          mode === "twemoji" ? (
            <EmojiImage key={index} char={part.text} />
          ) : (
            <span key={index} className="aui-emoji">
              {part.text}
            </span>
          )
        ) : (
          <Fragment key={index}>{part.text}</Fragment>
        ),
      )}
    </>
  );
};
