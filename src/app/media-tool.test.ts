import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  collectedMediaPath,
  dataUrlMime,
  mediaNameFromUrl,
  mediaOutputPath,
  mediaPlaceholder,
  parseMediaSource,
  urlHash,
} from "./media-source";
import { fetchModelResource } from "./model-fetch";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const mockInvoke = vi.mocked(invoke);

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

describe("fetchModelResource", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
  });

  it("invokes model_fetch_url with camelCase limits and decodes base64 bytes", async () => {
    const raw = Uint8Array.from([0, 1, 2, 128, 254, 255]);
    mockInvoke.mockResolvedValueOnce({
      status: 200,
      url: "https://cdn.example.com/a.png",
      contentType: "image/png",
      cfMitigated: null,
      dataBase64: btoa(String.fromCharCode(...raw)),
    });

    const result = await fetchModelResource({
      url: "https://cdn.example.com/a.png",
      maxBytes: 1024,
      timeoutMs: 5_000,
    });

    expect(mockInvoke).toHaveBeenCalledWith("model_fetch_url", {
      url: "https://cdn.example.com/a.png",
      maxBytes: 1024,
      timeoutMs: 5_000,
    });
    expect(result.status).toBe(200);
    expect(result.url).toBe("https://cdn.example.com/a.png");
    expect(result.contentType).toBe("image/png");
    expect(result.cfMitigated).toBeNull();
    expect(Array.from(result.data)).toEqual(Array.from(raw));
  });

  it("returns non-2xx status and empty data without throwing, omitting an unset timeout", async () => {
    mockInvoke.mockResolvedValueOnce({
      status: 404,
      url: "https://example.com/missing",
      contentType: null,
      cfMitigated: null,
      dataBase64: "",
    });

    const result = await fetchModelResource({
      url: "https://example.com/missing",
      maxBytes: 2048,
    });

    expect(mockInvoke).toHaveBeenCalledWith("model_fetch_url", {
      url: "https://example.com/missing",
      maxBytes: 2048,
    });
    expect(result.status).toBe(404);
    expect(result.data.byteLength).toBe(0);
    expect(result.contentType).toBeNull();
  });

  it("propagates native refusals such as byte-cap and SSRF rejections", async () => {
    mockInvoke.mockRejectedValueOnce("response exceeds the 1024 byte limit");
    await expect(
      fetchModelResource({ url: "https://example.com/big", maxBytes: 1024 }),
    ).rejects.toBe("response exceeds the 1024 byte limit");
  });
});
