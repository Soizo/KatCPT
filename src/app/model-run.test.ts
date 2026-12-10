import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { resilientFetch } from "./model-run";

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));
const mockFetch = vi.mocked(tauriFetch);

describe("resilientFetch", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockFetch.mockReset();
  });
  afterEach(() => {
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
});
