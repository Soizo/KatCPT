import { describe, expect, it } from "vitest";
import {
  collectedMediaPath,
  dataUrlMime,
  mediaNameFromUrl,
  mediaOutputPath,
  mediaPlaceholder,
  parseMediaSource,
  urlHash,
} from "./media-source";

describe("media source parsing", () => {
  it("reads attachment references and trims their id", () => {
    expect(parseMediaSource("attachment:att-1")).toEqual({
      kind: "attachment",
      id: "att-1",
    });
    expect(parseMediaSource(" attachment: att-2 ")).toEqual({
      kind: "attachment",
      id: "att-2",
    });
    expect(() => parseMediaSource("attachment:")).toThrow("no id");
  });

  it("normalizes workspace paths and rejects traversal", () => {
    expect(parseMediaSource("/workspace/plots/a.png")).toEqual({
      kind: "workspace",
      path: "plots/a.png",
    });
    expect(parseMediaSource("workspace/plots/a.png")).toEqual({
      kind: "workspace",
      path: "plots/a.png",
    });
    expect(parseMediaSource("plots/a.png")).toEqual({
      kind: "workspace",
      path: "plots/a.png",
    });
    expect(() => parseMediaSource("  ")).toThrow("empty");
    expect(() => parseMediaSource("/etc/passwd")).toThrow("not valid");
    expect(() => parseMediaSource("../secret.png")).toThrow("not valid");
    expect(() => parseMediaSource("plots/../secret.png")).toThrow("not valid");
  });
});

describe("media file naming", () => {
  it("collects a URL under a stable hash and MIME extension", () => {
    const first = collectedMediaPath("https://example.test/a.png", "image/png");
    const again = collectedMediaPath("https://example.test/a.png", "image/png");
    const other = collectedMediaPath("https://example.test/b.png", "image/png");
    expect(first).toBe(again);
    expect(first).not.toBe(other);
    expect(first).toMatch(/^\.katcpt\/collected\/[0-9a-f]{8}\.png$/);
    expect(
      collectedMediaPath("https://example.test/a.svg", "image/svg+xml"),
    ).toMatch(/\.svg$/);
  });

  it("falls back to the URL extension and then bin", () => {
    expect(
      collectedMediaPath(
        "https://example.test/a.webp",
        "application/octet-stream",
      ),
    ).toMatch(/\.webp$/);
    expect(
      collectedMediaPath(
        "https://example.test/download",
        "application/octet-stream",
      ),
    ).toMatch(/\.bin$/);
  });

  it("hashes URLs deterministically and reads display names and MIME types", () => {
    expect(urlHash("https://example.test/a")).toBe(
      urlHash("https://example.test/a"),
    );
    expect(urlHash("https://example.test/a")).not.toBe(
      urlHash("https://example.test/b"),
    );
    expect(mediaNameFromUrl("https://example.test/pic%20one.png?x=1")).toBe(
      "pic one.png",
    );
    expect(dataUrlMime("data:image/svg+xml;charset=utf-8,<svg/>")).toBe(
      "image/svg+xml",
    );
    expect(dataUrlMime("https://example.test/a.png")).toBe("");
  });

  it("sanitizes rendered output names under .katcpt/media", () => {
    expect(mediaOutputPath("my plot (1).png", "resize", 42)).toBe(
      ".katcpt/media/my-plot-1-resize-42.png",
    );
    expect(mediaOutputPath("!!!", "svg_png", 7)).toBe(
      ".katcpt/media/media-svg_png-7.png",
    );
  });
});

describe("media history placeholders", () => {
  it("names omitted images and files with their counts", () => {
    expect(mediaPlaceholder("image", "cat.png")).toBe(
      "[earlier image omitted: cat.png]",
    );
    expect(mediaPlaceholder("file", "notes.txt", 11)).toBe(
      "[earlier file omitted: notes.txt, 11 chars]",
    );
  });
});
