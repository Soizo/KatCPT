// @vitest-environment happy-dom
/** Namer regressions: the automatic switch, the configured service model,
 * the first-message fallback, and the sidebar's on-demand rename against
 * stored messages. Only the provider call is mocked; model resolution runs
 * for real against a seeded provider. */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { ThreadMessage } from "@assistant-ui/react";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
// Keep the real SDK; the Namer's provider call is the only mocked seam.
vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return { ...actual, generateText: vi.fn() };
});

import { generateText } from "ai";
import {
  autoRenameSession,
  fallbackSessionTitle,
  generateThreadTitle,
} from "./session-title";
import {
  initUserData,
  readPrefs,
  readSessionMeta,
  writePrefs,
  writeProviders,
  writeSessionMessages,
  writeSessionMeta,
} from "./user-data";

const mockInvoke = vi.mocked(invoke);
const mockGenerate = vi.mocked(generateText);

const message = (text: string): ThreadMessage =>
  ({
    id: "m1",
    role: "user",
    content: [{ type: "text", text }],
    attachments: [],
    createdAt: new Date(0),
  }) as unknown as ThreadMessage;

const namer = (auto: boolean, model?: string) => {
  writePrefs({
    ...readPrefs(),
    services: {
      ...readPrefs().services,
      namer: {
        auto,
        ...(model ? { model: { value: model } } : {}),
      },
    },
  });
};

beforeEach(async () => {
  mockGenerate.mockReset();
  mockInvoke.mockImplementation(async (cmd: string) => {
    if (cmd === "load_user_data") return null;
    if (cmd === "list_sessions") return [];
    return null;
  });
  await initUserData();
  writeProviders([
    {
      id: "local",
      name: "Local",
      format: "openai-compatible" as const,
      baseUrl: "https://example.test/v1",
      enabled: true,
      models: [{ id: "m", enabled: true }],
    },
  ]);
  await writeSessionMeta({
    id: "s1",
    agentId: "kat",
    title: "",
    createdAt: 1,
  });
});

describe("Namer titles", () => {
  it("leaves a session unnamed while automatic naming is off", async () => {
    namer(false, "local/m");
    await generateThreadTitle("s1", [message("Hello there")]);
    expect(mockGenerate).not.toHaveBeenCalled();
    expect(readSessionMeta("s1")?.title).toBe("");
  });

  it("uses the first message when no Namer model is set", async () => {
    namer(true);
    await generateThreadTitle("s1", [message("Hello there")]);
    expect(mockGenerate).not.toHaveBeenCalled();
    expect(readSessionMeta("s1")?.title).toBe("Hello there");
  });

  it("uses the configured Namer model when automatic naming is on", async () => {
    namer(true, "local/m");
    mockGenerate.mockResolvedValue({ text: "React Hook Debugging" } as never);
    await generateThreadTitle("s1", [message("Why does this effect loop?")]);
    expect(mockGenerate).toHaveBeenCalledOnce();
    const call = mockGenerate.mock.calls[0][0] as unknown as {
      model: { modelId: string };
      prompt: string;
    };
    expect(call.model.modelId).toBe("m");
    expect(call.prompt).toContain("Why does this effect loop?");
    expect(readSessionMeta("s1")?.title).toBe("React Hook Debugging");
  });

  it("falls back to the first message when the Namer run fails", async () => {
    namer(true, "local/m");
    mockGenerate.mockRejectedValue(new Error("provider down"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await generateThreadTitle("s1", [message("Hello there")]);
    } finally {
      logged.mockRestore();
    }
    expect(readSessionMeta("s1")?.title).toBe("Hello there");
  });

  it("renames a stored session on demand even with automatic naming off", async () => {
    namer(false, "local/m");
    await writeSessionMessages("s1", {
      messages: [
        { message: message("Name this conversation") as never, parentId: null },
      ],
    });
    mockGenerate.mockResolvedValue({ text: "Conversation Naming" } as never);
    const rename = vi.fn(async () => {});
    await autoRenameSession("s1", rename);
    expect(mockGenerate).toHaveBeenCalledOnce();
    expect(rename).toHaveBeenCalledWith("Conversation Naming");
    expect(readSessionMeta("s1")?.title).toBe("Conversation Naming");
  });
});

describe("fallbackSessionTitle", () => {
  it("shortens a long first user message", () => {
    const title = fallbackSessionTitle([message("x".repeat(80))]);
    expect(title).toHaveLength(50);
    expect(title.endsWith("...")).toBe(true);
  });

  it("skips non-user and command turns and names the first real message", () => {
    const command = {
      ...message("/compact"),
      metadata: { custom: { command: { name: "compact", args: "" } } },
    } as unknown as ThreadMessage;
    const assistant = {
      ...message("Earlier reply"),
      role: "assistant",
    } as unknown as ThreadMessage;
    expect(
      fallbackSessionTitle([assistant, command, message("Real question")]),
    ).toBe("Real question");
  });
});
