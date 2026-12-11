/** One emoji as a bundled Twemoji SVG, sized to the surrounding text. A
 *  missing asset (a newer Unicode than the pinned set) falls back to the
 *  character in the platform emoji font. */

import { useState, type FC } from "react";
import { cn } from "@/lib/utils";
import { twemojiSrc } from "./twemoji";

export const EmojiImage: FC<{ char: string; className?: string }> = ({
  char,
  className,
}) => {
  const [failed, setFailed] = useState(false);
  if (failed) return <span className={cn("aui-emoji", className)}>{char}</span>;
  return (
    <img
      src={twemojiSrc(char)}
      alt={char}
      data-char={char}
      draggable={false}
      className={cn("aui-emoji", className)}
      onError={() => setFailed(true)}
    />
  );
};
