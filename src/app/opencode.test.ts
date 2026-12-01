/** Search regressions: the provider-list readiness gate and the one retry a
 * lagging provider registry gets, against a mocked Rust byte-mover. */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const mockInvoke = vi.mocked(invoke);

const readyList = JSON.stringify({ data: [{ id: "exa" }] });
const emptyList = JSON.stringify({ data: [] });

beforeEach(() => {
  // The instance cache lives at module level, so every test imports fresh.
  vi.resetModules();
  vi.useFakeTimers();
  mockInvoke.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

/** The shared boot path every test starts from: the server answers at once. */
const boot = (overrides: Record<string, (args?: unknown) => unknown> = {}) =>
  mockInvoke.mockImplementation(async (cmd: string) => {
    if (overrides[cmd]) return overrides[cmd]();
    if (cmd === "save_opencode_config") return null;
    if (cmd === "opencode_start") return [4321, "pw"];
    if (cmd === "opencode_info") return 200;
    if (cmd === "opencode_providers") return [200, readyList];
    return null;
  });

const searchCalls = () =>
  mockInvoke.mock.calls.filter(([cmd]) => cmd === "opencode_search");

const resultsBody = JSON.stringify({
  data: {
    providerID: "exa",
    results: [
      { url: "https://apnews.com/a", title: "A", content: "alpha" },
      { url: "https://apnews.com/b", title: "B", content: "beta" },
    ],
  },
});

describe("searchWeb", () => {
  it("retries once when the provider registry lagged, then succeeds", async () => {
    let searches = 0;
    boot({
      opencode_search: () => {
        searches++;
        return searches === 1
          ? [400, '{"error":"websearch_provider_not_found"}']
          : [200, resultsBody];
      },
    });
    const { searchWeb } = await import("./opencode");
    const pending = searchWeb("news");
    // The first POST lands before the retry delay starts.
    await vi.advanceTimersByTimeAsync(0);
    expect(searchCalls()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(750);
    const results = await pending;
    expect(searchCalls()).toHaveLength(2);
    expect(results).toEqual([
      {
        title: "A",
        url: "https://apnews.com/a",
        domain: "apnews.com",
        content: "alpha",
      },
      {
        title: "B",
        url: "https://apnews.com/b",
        domain: "apnews.com",
        content: "beta",
      },
    ]);
  });

  it("does not retry another non-200 body", async () => {
    boot({
      opencode_search: () => [500, '{"error":"provider failed"}'],
    });
    const { searchWeb } = await import("./opencode");
    const pending = expect(searchWeb("news")).rejects.toThrow(
      "provider failed",
    );
    await vi.advanceTimersByTimeAsync(2000);
    await pending;
    expect(searchCalls()).toHaveLength(1);
  });
});

describe("ensureInstance", () => {
  it("gates readiness on the provider list containing the search provider", async () => {
    let providerCalls = 0;
    boot({
      opencode_providers: () => {
        providerCalls++;
        return providerCalls === 1 ? [200, emptyList] : [200, readyList];
      },
    });
    const { ensureInstance } = await import("./opencode");
    let resolved = false;
    const pending = ensureInstance().then((instance) => {
      resolved = true;
      return instance;
    });
    // The server is already up, but the list is still empty: keep waiting.
    await vi.advanceTimersByTimeAsync(100);
    expect(resolved).toBe(false);
    expect(providerCalls).toBe(1);
    await vi.advanceTimersByTimeAsync(500);
    await expect(pending).resolves.toEqual({ port: 4321, password: "pw" });
    expect(resolved).toBe(true);
    expect(providerCalls).toBe(2);
  });
});
