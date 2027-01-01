/** Bundled Twemoji artwork (jdecked/twemoji, CC-BY-4.0) kept as real colored
 * SVG files so avatars never render through the emoji text font. */

export const TWEMOJI_ASSET_VERSION = "17.0.3";

export const TWEMOJI_AVATAR_CODES = [
  "1f408",
  "1f43e",
  "1f916",
  "1f9e0",
  "1f525",
  "2728",
  "1f4da",
  "1f3a8",
  "1f52c",
  "1f680",
  "1f331",
  "1f319",
  "1f30d",
  "26a1",
  "1f48e",
  "1f3b5",
  "1f4ac",
  "1f511",
  "1f6e1",
  "1f3af",
  "1f47b",
  "1f47d",
  "1f984",
  "1f438",
  "1f985",
  "1f98a",
  "1f43b",
  "1f43c",
  "1f989",
  "1f427",
] as const;

const TWEMOJI_SET = new Set<string>(TWEMOJI_AVATAR_CODES);

export const twemojiAvatarValue = (code: string): string => `twemoji:${code}`;

export const normalizeAgentAvatar = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 3_000_000) return undefined;
  if (trimmed.startsWith("twemoji:")) {
    const code = trimmed.slice("twemoji:".length);
    return TWEMOJI_AVATAR_CODES.includes(code as never) ? trimmed : undefined;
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
    return `/avatars/twemoji/${avatar.slice("twemoji:".length)}.svg`;
  }
  return avatar;
};

export const isTwemojiAvatarCode = (code: string): boolean =>
  TWEMOJI_SET.has(code);
