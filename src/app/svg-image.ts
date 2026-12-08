/** SVG image parts reach the provider as raster images: the major model APIs
 * accept PNG, JPEG, WebP and GIF, not image/svg+xml. The stored attachment
 * keeps its SVG data URL for preview and reading; only the request copy is
 * converted. The browser's own renderer is enough, so no Chromium ships. */

import type { ModelMessage } from "ai";

export type SvgConversion = { image: string } | { text: string };

const MAX_SIDE = 2048;
const MAX_FALLBACK_TEXT = 60_000;
const MAX_CACHE = 16;

const cache = new Map<string, SvgConversion>();

const hash = (value: string): string => {
  let result = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16_777_619);
  }
  return `${value.length}:${(result >>> 0).toString(36)}`;
};

export const isSvgDataUrl = (value: string): boolean =>
  /^data:image\/svg\+xml(?:[;][^,]*)?,/i.test(value);

/** The XML source behind an SVG data URL, base64 or percent-encoded. */
export const svgDataUrlSource = (url: string): string => {
  const comma = url.indexOf(",");
  if (comma < 0) throw new Error("SVG data URL has no payload.");
  const meta = url.slice(0, comma);
  const body = url.slice(comma + 1);
  if (/;base64/i.test(meta)) {
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1)
      bytes[index] = binary.charCodeAt(index);
    return new TextDecoder().decode(bytes);
  }
  return decodeURIComponent(body);
};

export type RasterizedSvg = {
  dataUrl: string;
  width: number;
  height: number;
};

/** Render an SVG string through the webview's image pipeline and PNG-encode
 * the canvas. External resources that taint the canvas surface as an error,
 * which the caller turns into a text fallback. */
export const rasterizeSvgToPngResult = async (
  source: string,
  options: { maxSide?: number } = {},
): Promise<RasterizedSvg> => {
  if (typeof document === "undefined")
    throw new Error("SVG rendering needs a document.");
  const maxSide = options.maxSide ?? MAX_SIDE;
  const blob = new Blob([source], { type: "image/svg+xml" });
  const objectUrl = URL.createObjectURL(blob);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("The SVG could not be loaded."));
      image.src = objectUrl;
    });
    const width = image.naturalWidth || 1024;
    const height = image.naturalHeight || 1024;
    const scale = Math.min(1, maxSide / width, maxSide / height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No 2D canvas context is available.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return {
      dataUrl: canvas.toDataURL("image/png"),
      width: canvas.width,
      height: canvas.height,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
};

export const rasterizeSvgToPng = async (
  source: string,
  options: { maxSide?: number } = {},
): Promise<string> => (await rasterizeSvgToPngResult(source, options)).dataUrl;

/** Convert one SVG data URL; a failed render becomes readable text rather
 * than a rejected run. */
export const rasterizeSvgDataUrl = async (
  url: string,
  options: { maxSide?: number } = {},
): Promise<SvgConversion> => {
  const key = hash(url);
  const cached = cache.get(key);
  if (cached) return cached;
  let result: SvgConversion;
  try {
    result = { image: await rasterizeSvgToPng(svgDataUrlSource(url), options) };
  } catch {
    const source = (() => {
      try {
        return svgDataUrlSource(url);
      } catch {
        return "";
      }
    })();
    result = {
      text: `[This SVG could not be rendered as an image.${
        source
          ? `\n\n${source.slice(0, MAX_FALLBACK_TEXT)}${
              source.length > MAX_FALLBACK_TEXT ? "\n…" : ""
            }`
          : ""
      }]`,
    };
  }
  cache.set(key, result);
  if (cache.size > MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return result;
};

type ContentPart = Record<string, unknown>;

const mapPart = async (
  part: unknown,
  convert: (url: string) => Promise<SvgConversion>,
): Promise<unknown> => {
  if (typeof part !== "object" || part === null) return part;
  const value = part as ContentPart;
  if (
    value.type === "image" &&
    typeof value.image === "string" &&
    isSvgDataUrl(value.image)
  ) {
    const converted = await convert(value.image);
    return "image" in converted
      ? { ...value, image: converted.image }
      : { type: "text", text: converted.text };
  }
  if (value.type === "tool-result" && typeof value.output === "object") {
    const output = value.output as ContentPart;
    if (output.type === "content" && Array.isArray(output.value)) {
      return {
        ...value,
        output: {
          ...output,
          value: await Promise.all(
            output.value.map((item) => mapPart(item, convert)),
          ),
        },
      };
    }
  }
  return part;
};

/** Map every SVG image part in a request, including tool-result content. */
export const mapSvgImages = async (
  messages: readonly ModelMessage[],
  convert: (url: string) => Promise<SvgConversion>,
): Promise<ModelMessage[]> =>
  (await Promise.all(
    messages.map(async (message) => {
      if (!Array.isArray(message.content)) return message;
      return {
        ...message,
        content: await Promise.all(
          message.content.map((part) => mapPart(part, convert)),
        ),
      };
    }),
  )) as ModelMessage[];

const svgText = (url: string): SvgConversion => {
  try {
    const source = svgDataUrlSource(url);
    return {
      text: `[SVG source]\n\n${source.slice(0, MAX_FALLBACK_TEXT)}${
        source.length > MAX_FALLBACK_TEXT ? "\n…" : ""
      }`,
    };
  } catch {
    return { text: "[This SVG could not be read.]" };
  }
};

/** Rasterize for image models; hand the source to a text-only model instead,
 * because it cannot read an image part at all. */
export const rasterizeSvgModelMessages = (
  messages: readonly ModelMessage[],
  { images = true }: { images?: boolean } = {},
): Promise<ModelMessage[]> =>
  mapSvgImages(
    messages,
    images ? rasterizeSvgDataUrl : async (url) => svgText(url),
  );
