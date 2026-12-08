/** Emoji segmentation: plain text stays whole, each emoji sequence becomes its
 * own part, and the parts always rebuild the input. */

import { describe, expect, it } from "vitest";
import { splitEmoji } from "./emoji";

const emojiParts = (text: string) =>
  splitEmoji(text)
    .filter((part) => part.emoji)
    .map((part) => part.text);

const rejoin = (text: string) =>
  splitEmoji(text)
    .map((part) => part.text)
    .join("");

describe("splitEmoji", () => {
  it("keeps plain text in one part", () => {
    expect(splitEmoji("hello 世界")).toEqual([
      { text: "hello 世界", emoji: false },
    ]);
  });

  it("separates a glyph from the prose around it", () => {
    const text = "开头 😅 after emoji 还有文字";
    expect(emojiParts(text)).toEqual(["😅"]);
    expect(rejoin(text)).toBe(text);
  });

  it("keeps whole sequences together", () => {
    for (const sequence of ["👨‍👩‍👧‍👦", "🇯🇵", "👍🏽", "1️⃣", "#️⃣", "🏴󠁧󠁢󠁳󠁣󠁴󠁿"])
      expect(emojiParts(`a${sequence}b`)).toEqual([sequence]);
  });

  it("leaves text-presentation symbols in the prose", () => {
    expect(splitEmoji("© 2026 ™")).toEqual([
      { text: "© 2026 ™", emoji: false },
    ]);
    expect(emojiParts("©️")).toEqual(["©️"]);
  });
});
