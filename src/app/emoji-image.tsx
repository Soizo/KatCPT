/** One emoji as a bundled Twemoji SVG, sized to the surrounding text. A
 *  missing asset (a newer Unicode than the pinned set) falls back to the
 *  character in the platform emoji font. Field mirrors pass measured metrics
 *  through `style` so the image sits exactly where the native glyph would. */

import { useState, type CSSProperties, type FC } from "react";
import { cn } from "@/lib/utils";
import { twemojiSrc } from "./twemoji";

export const EmojiImage: FC<{
  char: string;
  className?: string;
  style?: CSSProperties;
}> = ({ char, className, style }) => {
  const [failed, setFailed] = useState(false);
  if (failed)
    return (
      <span className={cn("aui-emoji", className)} style={style}>
        {char}
      </span>
    );
  return (
    <img
      src={twemojiSrc(char)}
      alt={char}
      data-char={char}
      draggable={false}
      className={cn("aui-emoji", className)}
      style={style}
      onError={() => setFailed(true)}
    />
  );
};
