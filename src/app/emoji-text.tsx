import { Fragment } from "react";
import { splitEmoji } from "./emoji";

/** Plain text with every emoji in its own element, so the emoji font slot
 * (`.aui-emoji`) never shares a text run with the surrounding prose. Markdown
 * gets the same treatment from `rehypeEmoji`. */
export const EmojiText = ({ text }: { text: string }) => (
  <>
    {splitEmoji(text).map((part, index) =>
      part.emoji ? (
        <span key={index} className="aui-emoji">
          {part.text}
        </span>
      ) : (
        <Fragment key={index}>{part.text}</Fragment>
      ),
    )}
  </>
);
