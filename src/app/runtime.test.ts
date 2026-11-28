/** Runtime regressions: Demo dispatch and the configuration guards, against
 * a mocked byte-mover. Real streaming needs a live endpoint and stays a
 * manual check. */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type {
  ChatModelRunOptions,
  ChatModelRunResult,
} from "@assistant-ui/react";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));

import { chatModel } from "./runtime";
import { initUserData, writeProviders } from "./user-data";

const mockInvoke = vi.mocked(invoke);

beforeEach(async () => {
  mockInvoke.mockImplementation(async (cmd: string) => {
    if (cmd === "load_user_data") return null;
    if (cmd === "list_sessions") return [];
    return null;
  });
  await initUserData();
});

const options = (config: Record<string, unknown>): ChatModelRunOptions =>
  ({
    messages: [],
    runConfig: {},
    abortSignal: new AbortController().signal,
    context: { config },
    unstable_getMessage: () => ({}) as never,
  }) as unknown as ChatModelRunOptions;

/** Our adapter always returns a generator; narrow the union for the tests. */
const run = (config: Record<string, unknown>) =>
  chatModel.run(options(config)) as AsyncGenerator<ChatModelRunResult>;

describe("chat runtime", () => {
  it("streams the Demo showcase without any provider configured", async () => {
    const gen = run({ providerId: "demo" });
    const first = await gen.next();
    expect(first.done).toBe(false);
    expect(first.value?.content?.[0]?.type).toBe("text");
    await gen.return(undefined);
  });

  it("rejects a run for an unconfigured provider", async () => {
    const gen = run({ providerId: "ghost" });
    await expect(gen.next()).rejects.toThrow("not configured");
  });

  it("requires a base URL for openai-compatible providers", async () => {
    writeProviders([
      {
        id: "local",
        name: "Local",
        format: "openai-compatible",
        enabled: true,
        models: [{ id: "m", enabled: true }],
      },
    ]);
    const gen = run({ providerId: "local", modelId: "m" });
    await expect(gen.next()).rejects.toThrow("base URL");
  });
});
