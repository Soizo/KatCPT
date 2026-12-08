import { describe, expect, it } from "vitest";
import {
  base64Text,
  dataUrlToBlob,
  dataUrlToBytes,
  svgSourceFromDataUrl,
} from "./media-render";

const png = "data:image/png;base64,AQID";
const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';

describe("media helpers", () => {
  it("turns a data URL into a typed blob", () => {
    const blob = dataUrlToBlob(png);
    expect(blob.type).toBe("image/png");
    expect(blob.size).toBe(3);
  });

  it("decodes a PNG payload to bytes", () => {
    expect(Array.from(dataUrlToBytes(png))).toEqual([1, 2, 3]);
  });

  it("decodes base64 text for a workspace SVG", () => {
    expect(base64Text(btoa(svg))).toBe(svg);
  });

  it("extracts the SVG source from a data URL", () => {
    expect(svgSourceFromDataUrl(`data:image/svg+xml;base64,${btoa(svg)}`)).toBe(
      svg,
    );
  });
});
