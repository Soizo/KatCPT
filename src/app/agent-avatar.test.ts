import { describe, expect, it } from "vitest";
import { agentAvatarSrc, normalizeAgentAvatar } from "./agent-avatar";

describe("agent avatar values", () => {
  it("accepts bundled Twemoji, https URLs and png/svg data URLs", () => {
    expect(normalizeAgentAvatar("twemoji:1f408")).toBe("twemoji:1f408");
    expect(agentAvatarSrc("twemoji:1f408")).toBe("/avatars/twemoji/1f408.svg");
    expect(normalizeAgentAvatar(" https://example.com/a.png ")).toBe(
      "https://example.com/a.png",
    );
    expect(normalizeAgentAvatar("data:image/svg+xml;base64,PHN2Zy8+")).toBe(
      "data:image/svg+xml;base64,PHN2Zy8+",
    );
  });

  it("rejects unknown codes and non-image values", () => {
    expect(normalizeAgentAvatar("twemoji:not-hex")).toBeUndefined();
    expect(normalizeAgentAvatar("javascript:alert(1)")).toBeUndefined();
    expect(normalizeAgentAvatar("data:text/html,<b>x</b>")).toBeUndefined();
    expect(normalizeAgentAvatar("")).toBeUndefined();
  });
});
