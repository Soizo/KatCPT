// @vitest-environment happy-dom
/** The fetch layer's resilience boundaries: transient retries, the offline
 * wait, and aborts that end both immediately. */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { readConnectionStatus, waitForOnline } from "./connection";
import { resilientFetch } from "./model-run";

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));
const mockFetch = vi.mocked(tauriFetch);

/** Drive the store the way the browser would: the flag, then the event. */
const setNavigatorOnline = (value: boolean) => {
  Object.defineProperty(navigator, "onLine", { value, configurable: true });
  window.dispatchEvent(new Event(value ? "online" : "offline"));
};

describe("resilientFetch", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockFetch.mockReset();
  });
  afterEach(() => {
    setNavigatorOnline(true);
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

  it("gives up after three transient failures", async () => {
    const err = new Error("error sending request for url (x)");
    mockFetch.mockRejectedValue(err);
    const promise = resilientFetch("https://x", {});
    const assertion = expect(promise).rejects.toBe(err);
    await vi.advanceTimersByTimeAsync(2000);
    await assertion;
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it("waits for the connection while offline and sends when it returns", async () => {
    setNavigatorOnline(false);
    const ok = new Response("ok");
    mockFetch.mockResolvedValue(ok);
    const promise = resilientFetch("https://x", {});
    await vi.advanceTimersByTimeAsync(0);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(readConnectionStatus().activity).toBe("waiting");
    setNavigatorOnline(true);
    expect(await promise).toBe(ok);
    expect(mockFetch).toHaveBeenCalledTimes(1);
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
  afterEach(() => {
    setNavigatorOnline(true);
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
});
