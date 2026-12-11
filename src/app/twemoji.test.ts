import { describe, expect, it } from "vitest";
import { twemojiFile, twemojiSrc } from "./twemoji";

describe("twemoji asset names", () => {
  it("strips fe0f from singles and keycaps", () => {
    expect(twemojiFile("😂")).toBe("1f602.svg");
    expect(twemojiFile("❤️")).toBe("2764.svg");
    expect(twemojiFile("©️")).toBe("a9.svg");
    expect(twemojiFile("1️⃣")).toBe("31-20e3.svg");
  });

  it("keeps fe0f inside ZWJ sequences as the RGI form has it", () => {
    expect(twemojiFile("👨‍🌾")).toBe("1f468-200d-1f33e.svg");
    expect(twemojiFile("❤️‍🔥")).toBe("2764-fe0f-200d-1f525.svg");
    expect(twemojiFile("🏳️‍🌈")).toBe("1f3f3-fe0f-200d-1f308.svg");
  });

  it("handles the one shipped outlier: eye-in-speech-bubble", () => {
    expect(twemojiFile("👁️‍🗨️")).toBe("1f441-200d-1f5e8.svg");
  });

  it("keeps tag-sequence subdivision flags whole", () => {
    expect(twemojiFile("🏴󠁧󠁢󠁥󠁮󠁧󠁿")).toBe(
      "1f3f4-e0067-e0062-e0065-e006e-e0067-e007f.svg",
    );
  });

  it("serves from the bundled public folder", () => {
    expect(twemojiSrc("😂")).toBe("/twemoji/svg/1f602.svg");
  });
});
