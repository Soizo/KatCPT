import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import {
  agentAvatarSrc,
  emojiToTwemojiValue,
  KAT_DEFAULT_AVATAR,
  normalizeAgentAvatar,
} from "./agent-avatar";
import { agentFingerprint } from "./agent-docs";
import type { Agent } from "./user-data-schema";

describe("agent avatar values", () => {
  it("converts any emoji to a colored Twemoji SVG URL and keeps URL/data forms", () => {
    expect(emojiToTwemojiValue("🐈")).toBe("twemoji:1f408");
    expect(KAT_DEFAULT_AVATAR).toBe("twemoji:1f408");
    expect(emojiToTwemojiValue("❤️")).toBe("twemoji:2764");
    expect(emojiToTwemojiValue("hello")).toBeUndefined();
    expect(agentAvatarSrc("twemoji:1f408")).toBe(
      "https://cdn.jsdelivr.net/gh/jdecked/twemoji@17.0.3/assets/svg/1f408.svg",
    );
    expect(normalizeAgentAvatar(" https://example.com/a.png ")).toBe(
      "https://example.com/a.png",
    );
    expect(normalizeAgentAvatar("data:image/svg+xml;base64,PHN2Zy8+")).toBe(
      "data:image/svg+xml;base64,PHN2Zy8+",
    );
    expect(normalizeAgentAvatar("data:text/html,<b>x</b>")).toBeUndefined();
  });

  it("counts avatar and group-pause changes in the write fingerprint", () => {
    const base: Agent = { id: "kat", name: "Kat" };
    expect(agentFingerprint({ ...base, avatar: KAT_DEFAULT_AVATAR })).not.toBe(
      agentFingerprint(base),
    );
    expect(agentFingerprint({ ...base, disabledToolGroups: ["web"] })).not.toBe(
      agentFingerprint(base),
    );
  });
});
