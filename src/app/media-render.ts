/** Browser-side media helpers for the media tool. Video frames come from the
 * webview's own decoder, and SVG rendering shares the model-request rasterizer,
 * so no Chromium or FFmpeg ships with the app. */

import { decodeBase64 } from "./workspace";
import {
  rasterizeSvgToPngResult,
  svgDataUrlSource,
  type RasterizedSvg,
} from "./svg-image";

const MAX_SIDE = 2048;
const FRAME_TIMEOUT_MS = 20_000;

export type FrameResult = {
  dataUrl: string;
  width: number;
  height: number;
};

const dataUrlParts = (url: string): { meta: string; body: string } => {
  const comma = url.indexOf(",");
  if (comma < 0) throw new Error("The data URL has no payload.");
  return { meta: url.slice(5, comma), body: url.slice(comma + 1) };
};

export const dataUrlToBlob = (url: string): Blob => {
  const { meta, body } = dataUrlParts(url);
  const mime = meta.split(";")[0] || "application/octet-stream";
  if (/;base64/i.test(meta))
    return new Blob([decodeBase64(body)], { type: mime });
  return new Blob([decodeURIComponent(body)], { type: mime });
};

export const dataUrlToBytes = (url: string): Uint8Array<ArrayBuffer> => {
  const { meta, body } = dataUrlParts(url);
  if (/;base64/i.test(meta)) return decodeBase64(body);
  return new TextEncoder().encode(decodeURIComponent(body));
};

export const base64Text = (value: string): string =>
  new TextDecoder().decode(decodeBase64(value));

export const svgSourceFromDataUrl = (url: string): string =>
  svgDataUrlSource(url);

/** Draw one decoded video frame into a canvas and PNG-encode it. */
export const extractVideoFrame = (
  video: Blob,
  time: number,
  options: { maxSide?: number; timeoutMs?: number } = {},
): Promise<FrameResult> => {
  if (typeof document === "undefined")
    return Promise.reject(new Error("Video frames need a document."));
  const maxSide = options.maxSide ?? MAX_SIDE;
  const timeoutMs = options.timeoutMs ?? FRAME_TIMEOUT_MS;
  const objectUrl = URL.createObjectURL(video);
  const element = document.createElement("video");
  element.muted = true;
  element.playsInline = true;
  element.preload = "auto";

  return new Promise<FrameResult>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout>;
    const cleanup = () => {
      clearTimeout(timer);
      URL.revokeObjectURL(objectUrl);
      element.removeAttribute("src");
      element.load();
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const draw = () => {
      if (settled) return;
      try {
        const width = element.videoWidth;
        const height = element.videoHeight;
        if (!width || !height) throw new Error("The video has no frame size.");
        const scale = Math.min(1, maxSide / width, maxSide / height);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("No 2D canvas context is available.");
        context.drawImage(element, 0, 0, canvas.width, canvas.height);
        settled = true;
        cleanup();
        resolve({
          dataUrl: canvas.toDataURL("image/png"),
          width: canvas.width,
          height: canvas.height,
        });
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
      }
    };
    const seek = () => {
      const duration = Number.isFinite(element.duration)
        ? element.duration
        : time;
      const target = Math.min(Math.max(time, 0), Math.max(0, duration - 0.001));
      if (Math.abs(element.currentTime - target) < 0.0001) {
        if (element.readyState >= 2) draw();
        else element.addEventListener("loadeddata", draw, { once: true });
        return;
      }
      element.currentTime = target;
    };

    timer = setTimeout(
      () => fail(new Error("The video frame timed out.")),
      timeoutMs,
    );
    element.onerror = () => fail(new Error("The video could not be loaded."));
    element.onloadedmetadata = seek;
    element.onseeked = draw;
    element.src = objectUrl;
  });
};

export const renderSvg = (
  source: string,
  options: { maxSide?: number } = {},
): Promise<RasterizedSvg> => rasterizeSvgToPngResult(source, options);
