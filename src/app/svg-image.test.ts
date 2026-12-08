import { describe, expect, it } from "vitest";
import type { ModelMessage } from "ai";
import { isSvgDataUrl, mapSvgImages, svgDataUrlSource } from "./svg-image";

const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
const svgUrl = `data:image/svg+xml;base64,${btoa(svg)}`;
const pngUrl = "data:image/png;base64,AAAA";

const user = (content: unknown[]): ModelMessage[] => [
  { role: "user", content } as unknown as ModelMessage,
];

describe("SVG model requests", () => {
  it("recognises an SVG data URL", () => {
    expect(isSvgDataUrl(svgUrl)).toBe(true);
    expect(isSvgDataUrl("data:image/png;base64,AAAA")).toBe(false);
    expect(isSvgDataUrl("https://example.com/a.svg")).toBe(false);
  });

  it("reads base64 and percent-encoded sources", () => {
    expect(svgDataUrlSource(svgUrl)).toBe(svg);
    expect(
      svgDataUrlSource(`data:image/svg+xml,${encodeURIComponent(svg)}`),
    ).toBe(svg);
  });

  it("maps an SVG image part and keeps ordinary images alone", async () => {
    const converted = await mapSvgImages(
      user([
        { type: "text", text: "look" },
        { type: "image", image: svgUrl },
        { type: "image", image: pngUrl },
      ]),
      async () => ({ image: pngUrl }),
    );
    expect(converted[0]?.content).toEqual([
      { type: "text", text: "look" },
      { type: "image", image: pngUrl },
      { type: "image", image: pngUrl },
    ]);
  });

  it("turns a failed render into a text part", async () => {
    const converted = await mapSvgImages(
      user([{ type: "image", image: svgUrl }]),
      async () => ({ text: "[unavailable]" }),
    );
    expect(converted[0]?.content).toEqual([
      { type: "text", text: "[unavailable]" },
    ]);
  });

  it("maps images inside tool-result content", async () => {
    const messages = [
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "call",
            toolName: "media",
            output: {
              type: "content",
              value: [{ type: "image", image: svgUrl }],
            },
          },
        ],
      },
    ] as unknown as ModelMessage[];
    const converted = await mapSvgImages(messages, async () => ({
      image: pngUrl,
    }));
    const first = converted[0]!;
    const part = (
      first.content as unknown as { output: { value: unknown[] } }[]
    )[0]!;
    expect(part.output.value).toEqual([{ type: "image", image: pngUrl }]);
  });
});
