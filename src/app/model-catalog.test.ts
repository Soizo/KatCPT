/** Catalog regressions: dialect mapping, chat-only filtering, the offline
 * fallback, cache restore and failure behavior, against a mocked byte-mover
 * and HTTP plugin. */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import type { Provider } from "./user-data";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));

const mockInvoke = vi.mocked(invoke);
const mockFetch = vi.mocked(tauriFetch);

let cached: string | null;

beforeEach(() => {
  // Module state (the in-memory catalog) must not leak between tests.
  vi.resetModules();
  cached = null;
  mockInvoke.mockImplementation(async (cmd: string, args?: unknown) => {
    const a = (args ?? {}) as Record<string, unknown>;
    if (cmd === "load_model_catalog") return cached;
    if (cmd === "save_model_catalog") {
      cached = a.contents as string;
      return null;
    }
    return null;
  });
  mockFetch.mockReset();
});

const raw = {
  anthropic: {
    name: "Anthropic",
    npm: "@ai-sdk/anthropic",
    env: ["ANTHROPIC_API_KEY"],
    models: {
      "claude-x": {
        id: "claude-x",
        name: "Claude X",
        reasoning: true,
        reasoning_options: [{ type: "effort", values: ["low", "high"] }],
        tool_call: true,
        attachment: true,
        limit: { context: 200_000, output: 8_192 },
        modalities: { input: ["text", "image", "telepathy"], output: ["text"] },
      },
      "embed-x": {
        id: "embed-x",
        name: "Embed X",
        modalities: { input: ["text"], output: ["embedding"] },
      },
    },
  },
  groq: {
    name: "Groq",
    npm: "@ai-sdk/groq",
    models: { "llama-x": { id: "llama-x", name: "Llama X" } },
  },
  "image-only": {
    name: "Image Only",
    npm: "@ai-sdk/openai-compatible",
    models: {
      img: { id: "img", modalities: { input: ["text"], output: ["image"] } },
    },
  },
};

describe("model catalog", () => {
  it("stands on the curated seed until a cache or fetch arrives", async () => {
    const { loadCatalog, readCatalog } = await import("./model-catalog");
    await loadCatalog();
    const catalog = readCatalog();
    expect(catalog.fetchedAt).toBe(0);
    const openai = catalog.providers.find((p) => p.id === "openai");
    expect(openai?.format).toBe("openai");
    expect(openai?.models.length).toBeGreaterThan(0);
  });

  it("maps dialects, filters non-chat models and caches the fetch", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => raw,
    } as unknown as Response);
    const { refreshCatalog, subscribeCatalog } =
      await import("./model-catalog");
    let emitted = 0;
    const unsubscribe = subscribeCatalog(() => emitted++);
    const catalog = await refreshCatalog();
    expect(emitted).toBe(1);
    expect(catalog.fetchedAt).toBeGreaterThan(0);
    expect(catalog.providers.map((p) => p.id)).toEqual(["anthropic", "groq"]);

    const anthropic = catalog.providers[0];
    expect(anthropic.format).toBe("anthropic");
    expect(anthropic.models).toEqual([
      {
        id: "claude-x",
        name: "Claude X",
        reasoning: true,
        efforts: ["low", "high"],
        toolCall: true,
        attachment: true,
        inputs: ["text", "image"],
        contextWindow: 200_000,
      },
    ]);

    const groq = catalog.providers[1];
    expect(groq.format).toBe("openai-compatible");
    expect(groq.baseUrl).toBe("https://api.groq.com/openai/v1");
    expect(groq.models[0]).toEqual({
      id: "llama-x",
      name: "Llama X",
      reasoning: false,
      toolCall: false,
      attachment: false,
      inputs: ["text"],
    });

    const { modelContextWindow } = await import("./model-catalog");
    expect(modelContextWindow("anthropic", "claude-x")).toBe(200_000);
    expect(modelContextWindow("anthropic", "missing")).toBeUndefined();

    await vi.waitFor(() => expect(cached).toContain("claude-x"));
    unsubscribe();
  });

  it("restores a cached fetch at startup", async () => {
    cached = JSON.stringify({
      fetchedAt: 123,
      providers: [
        {
          id: "custom",
          name: "Custom",
          format: "openai-compatible",
          baseUrl: "http://localhost:11434/v1",
          env: [],
          models: [
            {
              id: "local",
              name: "Local",
              reasoning: false,
              toolCall: false,
              attachment: false,
            },
            {
              id: "image",
              name: "Image",
              reasoning: false,
              toolCall: true,
              attachment: true,
            },
          ],
        },
      ],
    });
    const { loadCatalog, readCatalog, modelCapabilities } =
      await import("./model-catalog");
    await loadCatalog();
    expect(readCatalog().fetchedAt).toBe(123);
    expect(readCatalog().providers[0].id).toBe("custom");
    // Old entries carry no inputs: attachment stands in for modalities.
    expect(modelCapabilities("custom", "image")).toEqual({
      toolCall: true,
      attachment: true,
      inputs: ["text", "image"],
      efforts: [],
    });
    expect(modelCapabilities("custom", "local")).toEqual({
      toolCall: false,
      attachment: false,
      inputs: ["text"],
      efforts: [],
    });
  });

  it("stays permissive for providers and models it cannot find", async () => {
    const { modelCapabilities } = await import("./model-catalog");
    expect(modelCapabilities("ghost", "m")).toEqual({
      toolCall: true,
      attachment: true,
      inputs: ["text", "image"],
    });
    expect(modelCapabilities("openai", "ghost")).toEqual({
      toolCall: true,
      attachment: true,
      inputs: ["text", "image"],
    });
    // The curated seed is known, so its own capabilities answer.
    expect(modelCapabilities("openai", "gpt-4o-mini")).toEqual({
      toolCall: true,
      attachment: true,
      inputs: ["text", "image"],
      efforts: [],
    });
  });

  it("keeps the previous catalog when a fetch fails", async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
    } as unknown as Response);
    const { refreshCatalog, readCatalog } = await import("./model-catalog");
    await expect(refreshCatalog()).rejects.toThrow("500");
    expect(readCatalog().fetchedAt).toBe(0);
    expect(cached).toBeNull();
  });

  it("names a known model and keeps an unknown model's id", async () => {
    const { loadCatalog, modelName } = await import("./model-catalog");
    await loadCatalog();
    expect(modelName("openai", "gpt-4o-mini")).toBe("GPT-4o mini");
    expect(modelName("openai", "ghost")).toBe("ghost");
    expect(modelName("ghost", "m")).toBe("m");
  });
});

describe("fetchProviderModels", () => {
  const provider = (overrides: Partial<Provider>): Provider => ({
    id: "p",
    name: "P",
    format: "google",
    enabled: true,
    models: [],
    ...overrides,
  });

  it("uses the official default version roots with header auth", async () => {
    const { fetchProviderModels } = await import("./model-catalog");
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ id: "m" }] }),
    } as unknown as Response);

    await fetchProviderModels(provider({ format: "openai" }), "sk-test");
    expect(mockFetch).toHaveBeenLastCalledWith(
      "https://api.openai.com/v1/models",
      { headers: { Authorization: "Bearer sk-test" } },
    );

    await fetchProviderModels(provider({ format: "anthropic" }), "sk-ant");
    expect(mockFetch).toHaveBeenLastCalledWith(
      "https://api.anthropic.com/v1/models",
      {
        headers: {
          "x-api-key": "sk-ant",
          "anthropic-version": "2023-06-01",
        },
      },
    );
  });

  it("sends a Google key in x-goog-api-key at the custom base URL, never official Google", async () => {
    const { fetchProviderModels } = await import("./model-catalog");
    const key = "AIza-secret-key";
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ models: [{ name: "models/gemini-custom" }] }),
    } as unknown as Response);

    const ids = await fetchProviderModels(
      provider({
        format: "google",
        baseUrl: "https://proxy.example.test/gemini/v1beta/",
      }),
      key,
    );
    expect(ids).toEqual(["gemini-custom"]);
    const [url, init] = mockFetch.mock.calls[0] ?? [];
    expect(url).toBe("https://proxy.example.test/gemini/v1beta/models");
    expect(String(url)).not.toContain(key);
    expect(String(url)).not.toContain("key=");
    expect(String(url)).not.toContain("generativelanguage.googleapis.com");
    expect(init?.headers).toEqual({ "x-goog-api-key": key });
  });

  it("uses Google's default version root without putting the key in the query", async () => {
    const { fetchProviderModels } = await import("./model-catalog");
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ models: [{ name: "models/gemini-x" }] }),
    } as unknown as Response);
    await expect(
      fetchProviderModels(provider({ format: "google" }), "AIza-default"),
    ).resolves.toEqual(["gemini-x"]);
    expect(mockFetch).toHaveBeenCalledWith(
      "https://generativelanguage.googleapis.com/v1beta/models",
      { headers: { "x-goog-api-key": "AIza-default" } },
    );
  });

  it("never doubles /v1 when an Anthropic custom base already includes it", async () => {
    const { fetchProviderModels } = await import("./model-catalog");
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ id: "claude-x" }] }),
    } as unknown as Response);
    await expect(
      fetchProviderModels(
        provider({
          format: "anthropic",
          baseUrl: "https://proxy.example.test/anthropic/v1/",
        }),
        "sk-custom",
      ),
    ).resolves.toEqual(["claude-x"]);
    expect(mockFetch).toHaveBeenCalledWith(
      "https://proxy.example.test/anthropic/v1/models",
      {
        headers: {
          "x-api-key": "sk-custom",
          "anthropic-version": "2023-06-01",
        },
      },
    );
  });

  it("keeps Bearer auth for OpenAI-compatible bases and rejects azure/bedrock", async () => {
    const { fetchProviderModels } = await import("./model-catalog");
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ id: "m" }] }),
    } as unknown as Response);
    await fetchProviderModels(
      provider({
        format: "openai-compatible",
        baseUrl: "https://proxy.example.test/v1/",
      }),
      "sk-compat",
    );
    expect(mockFetch).toHaveBeenCalledWith(
      "https://proxy.example.test/v1/models",
      { headers: { Authorization: "Bearer sk-compat" } },
    );

    mockFetch.mockClear();
    await expect(
      fetchProviderModels(provider({ format: "azure" }), "k"),
    ).rejects.toThrow("no model list for this format");
    await expect(
      fetchProviderModels(provider({ format: "bedrock" }), "k"),
    ).rejects.toThrow("no model list for this format");
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
