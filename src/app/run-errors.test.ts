/** Classification boundaries: a retryable transport failure must never be
 * confused with a provider content filter, and the continuation carries the
 * provider's own words, not the SDK's wrapper. */

import { describe, expect, it } from "vitest";
import {
  contentFilterReason,
  isContentFilterError,
  isTransientError,
  isTransportDropError,
} from "./run-errors";

describe("run error classification", () => {
  it("classifies transport failures as transient", () => {
    for (const message of [
      "error sending request for url (https://api.example.com/v1/chat)",
      "connection closed before message completed",
      "Connection reset by peer",
      "connection refused",
      "broken pipe",
      "socket hang up",
      "network error",
      "request timed out",
      "read ECONNRESET",
      "write EPIPE",
      "getaddrinfo ENOTFOUND api.example.com",
      "getaddrinfo EAI_AGAIN api.example.com",
      "fetch failed",
    ]) {
      expect(isTransientError(new Error(message))).toBe(true);
      expect(isContentFilterError(new Error(message))).toBe(false);
    }
  });

  it("classifies retryable HTTP statuses as transient, others as permanent", () => {
    for (const status of [408, 429, 500, 502, 503, 504]) {
      expect(
        isTransientError(
          Object.assign(new Error("provider error"), { statusCode: status }),
        ),
      ).toBe(true);
      expect(isTransientError(new Error(`HTTP ${status} from provider`))).toBe(
        true,
      );
    }
    expect(isTransientError(new Error("HTTP 400 Bad Request"))).toBe(false);
    expect(isTransientError(new Error("HTTP 401 Unauthorized"))).toBe(false);
    expect(isTransientError(new Error("HTTP 404 Not Found"))).toBe(false);
    expect(
      isTransientError(
        Object.assign(new Error("bad key"), { statusCode: 401 }),
      ),
    ).toBe(false);
  });

  it("recognizes the providers' content-filter signals", () => {
    for (const message of [
      "AI_StreamProviderError: Output data may contain inappropriate content.",
      "content_filter",
      "content filter",
      "ContentFilter",
      "data_inspection_failed",
      "content_policy_violation",
      "prohibited content",
      "safety system blocked the reply",
      "responsibleai policy",
      "blocked content",
    ])
      expect(isContentFilterError(new Error(message))).toBe(true);
    expect(isContentFilterError(new Error("HTTP 401 Unauthorized"))).toBe(
      false,
    );
  });

  it("never retries a content filter, even on a retryable status", () => {
    const error = new Error(
      "AI_StreamProviderError: Output data may contain inappropriate content.",
    );
    expect(isTransientError(error)).toBe(false);
    expect(
      isTransientError(
        Object.assign(new Error("data_inspection_failed"), { statusCode: 500 }),
      ),
    ).toBe(false);
  });

  it("matches pure transport drops but excludes every HTTP status signal", () => {
    for (const message of [
      "socket reset",
      "Socket closed by remote host",
      "socket hang up",
      "connection reset by peer",
      "connection closed before message completed",
      "broken pipe",
      "read ECONNRESET",
      "fetch failed",
      "request network failure",
      "network request failed",
      "error sending request for url (https://api.example.com/v1/chat)",
    ])
      expect(isTransportDropError(new Error(message))).toBe(true);

    for (const status of [400, 408, 429, 500, 502, 503, 504]) {
      expect(
        isTransportDropError(
          Object.assign(new Error("connection reset"), { statusCode: status }),
        ),
      ).toBe(false);
      expect(
        isTransportDropError(new Error(`HTTP ${status} Service Unavailable`)),
      ).toBe(false);
      expect(
        isTransportDropError(new Error(`status code ${status}: fetch failed`)),
      ).toBe(false);
    }
    const abort = new Error("fetch failed");
    abort.name = "AbortError";
    expect(isTransportDropError(abort)).toBe(false);
    expect(
      isTransportDropError(new Error("inappropriate content: fetch failed")),
    ).toBe(false);
  });

  it("extracts the provider's reason without the error class prefix", () => {
    const reason = "Output data may contain inappropriate content.";
    expect(
      contentFilterReason(new Error(`AI_StreamProviderError: ${reason}`)),
    ).toBe(reason);
    expect(
      contentFilterReason(`Error: AI_StreamProviderError: ${reason}`),
    ).toBe(reason);
    expect(contentFilterReason(new Error(reason))).toBe(reason);
    expect(contentFilterReason(new Error("data_inspection_failed"))).toBe(
      "data_inspection_failed",
    );
  });
});
