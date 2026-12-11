/** One emoji as a bundled Twemoji SVG, sized to the surrounding text. A
 *  missing asset (a newer Unicode than the pinned set) falls back to the
 *  character in the platform emoji font. The inline wrapper span carries
 *  the selection highlight bar: WebKit paints no selection background
 *  behind the replaced image itself. */

import { useState, type FC } from "react";
import { twemojiSrc } from "./twemoji";

export const EmojiImage: FC<{ char: string }> = ({ char }) => {
  const [failed, setFailed] = useState(false);
  if (failed) return <span className="aui-emoji">{char}</span>;
  return (
    <span className="aui-emoji-wrap">
      <img
        src={twemojiSrc(char)}
        alt={char}
        data-char={char}
        draggable={false}
        className="aui-emoji"
        onError={() => setFailed(true)}
      />
    </span>
  );
};
