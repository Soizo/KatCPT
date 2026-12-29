// @vitest-environment happy-dom
/** The fetch layer's resilience boundaries: transient retries, the offline
 * wait, and aborts that end both immediately. */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { readConnectionStatus, waitForOnline } from "./connection";
import { modelFor, resilientFetch } from "./model-run";

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));
const mockFetch = vi.mocked(tauriFetch);

/** Drive the store the way the browser would: the flag, then the event. */
const setNavigatorOnline = (value: boolean) => {
  Object.defineProperty(navigator, "onLine", { value, configurable: true });
  window.dispatchEvent(new Event(value ? "online" : "offline"));
};

describe("openai-compatible model requests", () => {
  it("sends tool-result images as multipart image_url parts", async () => {
    const model = (await modelFor(
      {
        id: "alibaba-token-plan-cn",
        name: "Alibaba Token Plan CN",
        format: "openai-compatible",
        baseUrl: "https://token-plan.example.test/compatible-mode/v1",
        enabled: true,
        models: [{ id: "qwen3.8-flash", enabled: true }],
      },
      "qwen3.8-flash",
      "key",
    )) as unknown as {
      prepareRequest: (options: unknown) => Promise<{
        body: { messages: { role: string; content?: unknown }[] };
      }>;
    };
    const { body } = await model.prepareRequest({
      prompt: [
        { role: "user", content: [{ type: "text", text: "look" }] },
        {
          role: "assistant",
          content: [
            {
              type: "tool-call",
              toolCallId: "call-1",
              toolName: "media",
              input: "{}",
            },
          ],
        },
        {
          role: "tool",
          content: [
            {
              type: "tool-result",
              toolCallId: "call-1",
              toolName: "media",
              output: {
                type: "content",
                value: [
                  { type: "text", text: "Saved" },
                  {
                    type: "file",
                    mediaType: "image/png",
                    data: { type: "data", data: "AQID" },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const tool = body.messages.find((entry) => entry.role === "tool");
    expect(tool?.content).toEqual([
      { type: "text", text: "Saved" },
      { type: "image_url", image_url: { url: "data:image/png;base64,AQID" } },
    ]);
  });

  it("normalizes chat base URLs with the shared version-root helper", async () => {
    const baseUrlOf = async (provider: Parameters<typeof modelFor>[0]) =>
      (
        (await modelFor(provider, "m", "k")) as unknown as {
          config: { baseURL: string };
        }
      ).config.baseURL;
    expect(
      await baseUrlOf({
        id: "openai",
        name: "OpenAI",
        format: "openai",
        baseUrl: "https://proxy.test/v1/",
        enabled: true,
        models: [],
      }),
    ).toBe("https://proxy.test/v1");
    expect(
      await baseUrlOf({
        id: "anthropic",
        name: "Anthropic",
        format: "anthropic",
        enabled: true,
        models: [],
      }),
    ).toBe("https://api.anthropic.com/v1");
    expect(
      await baseUrlOf({
        id: "google",
        name: "Google",
        format: "google",
        enabled: true,
        models: [],
      }),
    ).toBe("https://generativelanguage.googleapis.com/v1beta");
  });
});

describe("resilientFetch", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockFetch.mockReset();
  });
  afterEach(async () => {
    setNavigatorOnline(true);
    // Exhaust any waiter a failed assertion left behind so it cannot probe
    // into the next test's mock.
    await vi.advanceTimersByTimeAsync(200_000);
    vi.useRealTimers();
  });

  it("retries a transient send failure and returns the fresh response", async () => {
    const ok = new Response("ok");
    mockFetch
      .mockRejectedValueOnce(new Error("error sending request for url (x)"))
      .mockRejectedValueOnce(new Error("connection reset"))
      .mockResolvedValueOnce(ok);
    const promise = resilientFetch("https://x", {});
    await vi.advanceTimersByTimeAsync(2000);
    expect(await promise).toBe(ok);
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it("never retries an abort", async () => {
    const abort = new DOMException("aborted", "AbortError");
    mockFetch.mockRejectedValueOnce(abort);
    await expect(resilientFetch("https://x", {})).rejects.toBe(abort);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("does not retry a non-transient error", async () => {
    const err = new Error("HTTP 401 Unauthorized");
    mockFetch.mockRejectedValueOnce(err);
    await expect(resilientFetch("https://x", {})).rejects.toBe(err);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("gives up after a bounded probe wait", async () => {
    const err = new Error("error sending request for url (x)");
    mockFetch.mockRejectedValue(err);
    const promise = resilientFetch("https://x", {});
    const assertion = expect(promise).rejects.toThrow(
      "connection did not return",
    );
    // Three quick attempts, then one HEAD probe per round up to the bound.
    await vi.advanceTimersByTimeAsync(200_000);
    await assertion;
    expect(mockFetch).toHaveBeenCalledTimes(3 + 40);
    for (const [, init] of mockFetch.mock.calls.slice(3))
      expect(init?.method).toBe("HEAD");
    expect(readConnectionStatus().activity).toBe("idle");
  });

  it("never replays an online POST after an ambiguous transport failure", async () => {
    const failure = new Error("error sending request for url (x)");
    mockFetch.mockRejectedValue(failure);
    await expect(
      resilientFetch("https://api.example.test/v1/chat", {
        method: "POST",
        body: "payload",
      }),
    ).rejects.toBe(failure);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(readConnectionStatus().activity).toBe("idle");
  });

  it("never substitutes a HEAD probe response for an offline POST", async () => {
    setNavigatorOnline(false);
    const probeAnswer = new Response("probe", { status: 405 });
    const business = new Response("business");
    mockFetch
      .mockResolvedValueOnce(probeAnswer)
      .mockResolvedValueOnce(business);
    const promise = resilientFetch("https://api.example.test/v1/chat", {
      method: "POST",
      body: "payload",
    });
    setNavigatorOnline(true);
    expect(await promise).toBe(business);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls[0]?.[1]?.method).toBe("HEAD");
    expect(mockFetch.mock.calls[1]?.[1]).toMatchObject({
      method: "POST",
      body: "payload",
    });
  });

  it("an abort cancels the probe wait at once", async () => {
    const controller = new AbortController();
    mockFetch.mockRejectedValue(new Error("error sending request for url (x)"));
    const promise = resilientFetch("https://x", {
      signal: controller.signal,
    });
    await vi.advanceTimersByTimeAsync(1201);
    expect(readConnectionStatus().activity).toBe("waiting");
    const assertion = expect(promise).rejects.toMatchObject({
      name: "AbortError",
    });
    controller.abort();
    await assertion;
    await vi.advanceTimersByTimeAsync(30_000);
    // Three quick attempts plus the one probe before the abort; no more.
    expect(mockFetch).toHaveBeenCalledTimes(4);
    expect(readConnectionStatus().activity).toBe("idle");
  });

  it("passes a 429 response through as a quota answer, not a connection wait", async () => {
    const quota = new Response("rate limited", { status: 429 });
    mockFetch.mockResolvedValueOnce(quota);
    const promise = resilientFetch("https://x", {});
    expect(await promise).toBe(quota);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(readConnectionStatus().activity).toBe("idle");
  });

  it("waits for a HEAD probe while offline and sends the original request once", async () => {
    setNavigatorOnline(false);
    const probeAnswer = new Response("probe");
    const ok = new Response("ok");
    mockFetch.mockResolvedValueOnce(probeAnswer).mockResolvedValueOnce(ok);
    const promise = resilientFetch("https://x/v1/chat", {
      method: "POST",
      body: "hi",
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(readConnectionStatus().activity).toBe("waiting");
    setNavigatorOnline(true);
    expect(await promise).toBe(ok);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls[0]?.[1]?.method).toBe("HEAD");
    expect(mockFetch.mock.calls[1]?.[1]).toMatchObject({
      method: "POST",
      body: "hi",
    });
    expect(readConnectionStatus().activity).toBe("idle");
  });

  it("rejects an abort while waiting for the connection", async () => {
    setNavigatorOnline(false);
    const controller = new AbortController();
    const promise = resilientFetch("https://x", {
      signal: controller.signal,
    });
    await vi.advanceTimersByTimeAsync(0);
    const assertion = expect(promise).rejects.toMatchObject({
      name: "AbortError",
    });
    controller.abort();
    await assertion;
    expect(mockFetch).not.toHaveBeenCalled();
    expect(readConnectionStatus().activity).toBe("idle");
  });

  it("stops the retry backoff on abort", async () => {
    const controller = new AbortController();
    mockFetch.mockRejectedValue(new Error("error sending request for url (x)"));
    const promise = resilientFetch("https://x", {
      signal: controller.signal,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(readConnectionStatus().activity).toBe("retrying");
    const assertion = expect(promise).rejects.toMatchObject({
      name: "AbortError",
    });
    controller.abort();
    await assertion;
    await vi.advanceTimersByTimeAsync(2000);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(readConnectionStatus().activity).toBe("idle");
  });
});

describe("waitForOnline", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(async () => {
    setNavigatorOnline(true);
    await vi.advanceTimersByTimeAsync(200_000);
    vi.useRealTimers();
  });

  it("resolves immediately while online", async () => {
    await expect(waitForOnline()).resolves.toBeUndefined();
  });

  it("rejects a signal that is already aborted", async () => {
    setNavigatorOnline(false);
    const controller = new AbortController();
    controller.abort();
    await expect(waitForOnline(controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("with a probe, a stale online flag does not resolve the wait", async () => {
    let answers = false;
    const probe = vi.fn(async () => answers);
    const promise = waitForOnline(null, probe);
    await vi.advanceTimersByTimeAsync(0);
    expect(probe).toHaveBeenCalledTimes(1);
    answers = true;
    await vi.advanceTimersByTimeAsync(3000);
    await expect(promise).resolves.toBeUndefined();
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it("with a probe, an online event verifies at once", async () => {
    setNavigatorOnline(false);
    const probe = vi.fn(async () => true);
    const promise = waitForOnline(null, probe);
    await vi.advanceTimersByTimeAsync(0);
    // Offline: the loop waits for the event or the interval, not a blind send.
    expect(probe).not.toHaveBeenCalled();
    setNavigatorOnline(true);
    await expect(promise).resolves.toBeUndefined();
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it("with a probe, an abort rejects immediately", async () => {
    const controller = new AbortController();
    const probe = vi.fn(async () => false);
    const promise = waitForOnline(controller.signal, probe);
    const assertion = expect(promise).rejects.toMatchObject({
      name: "AbortError",
    });
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    await assertion;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it("with a probe, the wait is bounded", async () => {
    const probe = vi.fn(async () => false);
    const promise = waitForOnline(null, probe);
    const assertion = expect(promise).rejects.toThrow(
      "connection did not return",
    );
    await vi.advanceTimersByTimeAsync(200_000);
    await assertion;
    expect(probe).toHaveBeenCalledTimes(40);
  });
});
