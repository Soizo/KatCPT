/** The capability bridge: catalog lookup, accept strings and the attachment
 * adapter's file gate, against a mocked byte-mover. */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  SimpleImageAttachmentAdapter,
  SimpleTextAttachmentAdapter,
} from "@assistant-ui/react";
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

// The accepted path hands the file to an official adapter; keep the spy's
// promise so no real FileReader runs on a minimal File stand-in.
vi.spyOn(SimpleImageAttachmentAdapter.prototype, "add").mockResolvedValue({
  id: "pending",
} as never);
vi.spyOn(SimpleTextAttachmentAdapter.prototype, "add").mockResolvedValue({
  id: "pending",
} as never);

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

  it("offers nothing to a model without file support", () => {
    setCurrentModel("test", "no-files");
    expect(attachmentAccept()).toBe("");
  });

  it("adds images only when the model reads them", () => {
    setCurrentModel("test", "vision");
    expect(attachmentAccept()).toContain("image/*");
    setCurrentModel("test", "text-only");
    expect(attachmentAccept()).not.toContain("image/*");
    expect(attachmentAccept()).toContain("text/plain");
  });

  it("gates files through the accept list the composer core checks", () => {
    const image = { name: "cat.png", type: "image/png" } as File;
    setCurrentModel("test", "text-only");
    expect(fileMatchesAccept(image, attachmentsAdapter.accept)).toBe(false);
    setCurrentModel("test", "vision");
    expect(fileMatchesAccept(image, attachmentsAdapter.accept)).toBe(true);
    setCurrentModel("test", "no-files");
    expect(attachmentsAdapter.accept).toBe("");
  });

  it("accepts a file the current model reads", async () => {
    setCurrentModel("test", "vision");
    const image = { name: "cat.png", type: "image/png" } as File;
    await expect(attachmentsAdapter.add({ file: image })).resolves.toEqual({
      id: "pending",
    });
  });
});
