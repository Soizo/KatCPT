/** The capability bridge: catalog lookup, accept strings and the attachment
 * adapter's file gate, against a mocked byte-mover. */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { fileMatchesAccept } from "@assistant-ui/core/internal";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));

import { loadCatalog } from "./model-catalog";
import {
  attachmentAccept,
  currentCapabilities,
  readCurrentModel,
  setCurrentModel,
  subscribeCurrentModel,
} from "./model-capabilities";
import { attachmentsAdapter } from "./attachments";

const mockInvoke = vi.mocked(invoke);

/** One provider in the shape loadCatalog reads back from the cache. */
const cachedCatalog = (models: object[]) =>
  JSON.stringify({
    fetchedAt: 1,
    providers: [
      { id: "test", name: "Test", format: "openai", env: [], models },
    ],
  });

const models = [
  {
    id: "vision",
    name: "Vision",
    reasoning: false,
    toolCall: true,
    attachment: true,
    inputs: ["text", "image"],
  },
  {
    id: "text-only",
    name: "Text Only",
    reasoning: false,
    toolCall: true,
    attachment: true,
    inputs: ["text"],
  },
  {
    id: "no-files",
    name: "No Files",
    reasoning: false,
    toolCall: true,
    attachment: false,
    inputs: ["text"],
  },
];

// The accepted path hands the file to an official adapter; its add only reads
// the file's name, type and size, so a minimal stand-in stays enough.

beforeEach(async () => {
  mockInvoke.mockImplementation(async (cmd: string) => {
    if (cmd === "load_model_catalog") return cachedCatalog(models);
    return null;
  });
  await loadCatalog();
  setCurrentModel("test", "vision");
});

describe("model capabilities", () => {
  it("keeps the pending selection readable", () => {
    setCurrentModel("test", "text-only");
    expect(readCurrentModel()).toEqual({
      providerId: "test",
      modelId: "text-only",
    });
    let notified = 0;
    const unsubscribe = subscribeCurrentModel(() => notified++);
    setCurrentModel("test", "no-files");
    expect(notified).toBe(1);
    unsubscribe();
  });

  it("reads the current model's catalog flags", () => {
    setCurrentModel("test", "no-files");
    expect(currentCapabilities()).toMatchObject({
      toolCall: true,
      attachment: false,
      inputs: ["text"],
    });
    // Nothing registered (an empty id) stays permissive.
    setCurrentModel("", "");
    expect(currentCapabilities()).toEqual({
      toolCall: true,
      attachment: true,
      inputs: ["text", "image"],
    });
  });

  it("keeps text available to a model without file support", () => {
    setCurrentModel("test", "no-files");
    expect(attachmentAccept()).not.toBe("");
    expect(attachmentAccept()).not.toContain("image/*");
    expect(attachmentAccept()).toContain("text/*");
    expect(attachmentAccept()).toContain(".py");
  });

  it("adds images only when the model reads them", () => {
    setCurrentModel("test", "vision");
    expect(attachmentAccept()).toContain("image/*");
    expect(attachmentAccept()).toContain(".png");
    setCurrentModel("test", "text-only");
    expect(attachmentAccept()).not.toContain("image/*");
    expect(attachmentAccept()).not.toContain(".png");
    expect(attachmentAccept()).toContain("text/*");
  });

  it("gates files through the accept list the composer core checks", () => {
    const image = { name: "cat.png", type: "image/png" } as File;
    const untyped = { name: "cat.png", type: "" } as File;
    const nameless = { name: "notes", type: "" } as File;
    setCurrentModel("test", "text-only");
    expect(fileMatchesAccept(image, attachmentsAdapter.accept)).toBe(false);
    expect(fileMatchesAccept(untyped, attachmentsAdapter.accept)).toBe(false);
    expect(fileMatchesAccept(nameless, attachmentsAdapter.accept)).toBe(false);
    setCurrentModel("test", "vision");
    expect(fileMatchesAccept(image, attachmentsAdapter.accept)).toBe(true);
    expect(fileMatchesAccept(untyped, attachmentsAdapter.accept)).toBe(true);
    expect(fileMatchesAccept(nameless, attachmentsAdapter.accept)).toBe(false);
    setCurrentModel("test", "no-files");
    expect(attachmentsAdapter.accept).not.toBe("");
    expect(fileMatchesAccept(image, attachmentsAdapter.accept)).toBe(false);
  });

  it("accepts the text types the OS reports with no MIME or a code MIME", () => {
    const textFiles = [
      { name: "main.py", type: "text/x-python" },
      { name: "main.ts", type: "" },
      { name: "config.yaml", type: "text/yaml" },
      { name: "README.md", type: "" },
      { name: "notes.txt", type: "application/octet-stream" },
      { name: "run.sh", type: "application/x-sh" },
    ] as File[];
    setCurrentModel("test", "text-only");
    for (const file of textFiles)
      expect(fileMatchesAccept(file, attachmentsAdapter.accept)).toBe(true);
  });

  it("routes SVG by the current model's image capability", async () => {
    const svg = new File(["<svg/>"], "diagram.svg", { type: "" });
    setCurrentModel("test", "vision");
    expect(fileMatchesAccept(svg, attachmentsAdapter.accept)).toBe(true);
    expect(await attachmentsAdapter.add({ file: svg })).toMatchObject({
      type: "image",
      contentType: "image/svg+xml",
    });

    setCurrentModel("test", "text-only");
    expect(fileMatchesAccept(svg, attachmentsAdapter.accept)).toBe(true);
    expect(await attachmentsAdapter.add({ file: svg })).toMatchObject({
      type: "document",
    });
  });

  it("accepts a file the current model reads", async () => {
    setCurrentModel("test", "vision");
    const image = { name: "cat.png", type: "image/png" } as File;
    await expect(
      attachmentsAdapter.add({ file: image }),
    ).resolves.toMatchObject({
      type: "image",
      name: "cat.png",
      contentType: "image/png",
    });
  });

  it("takes an image whose MIME type the OS left empty", async () => {
    setCurrentModel("test", "vision");
    const file = new File([Uint8Array.from([1, 2, 3])], "cat.png", {
      type: "",
    });
    expect(fileMatchesAccept(file, attachmentsAdapter.accept)).toBe(true);
    const pending = await attachmentsAdapter.add({ file });
    const complete = await attachmentsAdapter.send(pending as never, {});
    expect(complete.content).toEqual([
      {
        type: "image",
        image: "data:image/png;base64,AQID",
        filename: "cat.png",
      },
    ]);
  });

  it("rejects oversized images and text before reading them into data URLs", async () => {
    setCurrentModel("test", "vision");
    const bigImage = {
      name: "huge.png",
      type: "image/png",
      size: 8 * 1024 * 1024 + 1,
    } as File;
    const bigText = {
      name: "huge.txt",
      type: "text/plain",
      size: 4 * 1024 * 1024 + 1,
    } as File;
    await expect(attachmentsAdapter.add({ file: bigImage })).rejects.toThrow(
      "8 MB",
    );
    await expect(attachmentsAdapter.add({ file: bigText })).rejects.toThrow(
      "4 MB",
    );
  });

  it("keeps sending text files through the text adapter", async () => {
    setCurrentModel("test", "vision");
    const file = new File(["hello"], "notes.txt", { type: "text/plain" });
    const pending = await attachmentsAdapter.add({ file });
    const complete = await attachmentsAdapter.send(pending as never, {});
    const part = complete.content?.[0] as { type: string; text: string };
    expect(part.type).toBe("text");
    expect(part.text).toContain("hello");
  });
});
