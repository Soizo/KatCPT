/** Twemoji asset lookup: one emoji sequence maps to one bundled SVG under
 *  public/twemoji/svg (fetched at postinstall, shipped in the bundle).
 *
 *  jdecked/twemoji names files by lowercase hex codepoints joined with "-".
 *  FE0F is stripped from non-ZWJ sequences (singles and keycaps alike) but
 *  kept inside ZWJ sequences exactly as in the RGI form — with one shipped
 *  outlier: eye-in-speech-bubble drops both FE0Fs. The fetch script
 *  spot-checks these conventions against the pinned tag. */

const EYE_IN_SPEECH_BUBBLE = "1f441-fe0f-200d-1f5e8-fe0f";

export const twemojiFile = (sequence: string): string => {
  const points = Array.from(sequence, (char) =>
    (char.codePointAt(0) ?? 0).toString(16),
  );
  const joined = points.join("-");
  const keepFe0f = points.includes("200d") && joined !== EYE_IN_SPEECH_BUBBLE;
  const kept = keepFe0f ? points : points.filter((point) => point !== "fe0f");
  return `${kept.join("-")}.svg`;
};

export const twemojiSrc = (sequence: string): string =>
  `/twemoji/svg/${twemojiFile(sequence)}`;
