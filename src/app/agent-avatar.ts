/** Colored Twemoji SVG avatars via @twemoji/api's official jdecked asset CDN
 * (never text-font emoji). Input is any emoji text; the callback hands back
 * Twemoji's exact hyphenated codepoint path segment. */

import twemoji from "@twemoji/api";

export const emojiToTwemojiValue = (input: string): string | undefined => {
  const text = input.trim();
  if (!text || text.length > 64) return undefined;
  let value: string | undefined;
  twemoji.parse(text, (icon) => {
    if (!value) value = `twemoji:${icon}`;
    return false;
  });
  return value;
};

export const KAT_DEFAULT_AVATAR = emojiToTwemojiValue("🐈") ?? "twemoji:1f408";

export const normalizeAgentAvatar = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 3_000_000) return undefined;
  if (trimmed.startsWith("twemoji:")) {
    const code = trimmed.slice("twemoji:".length);
    return /^[0-9a-f]+(-[0-9a-f]+)*$/.test(code) ? trimmed : undefined;
  }
  if (
    /^https?:\/\//i.test(trimmed) ||
    /^data:image\/(png|svg\+xml)[;,]/i.test(trimmed)
  ) {
    return trimmed;
  }
  return undefined;
};

export const agentAvatarSrc = (avatar: string): string => {
  if (avatar.startsWith("twemoji:")) {
    return `${twemoji.base}svg/${avatar.slice("twemoji:".length)}.svg`;
  }
  return avatar;
};
