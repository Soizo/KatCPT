/** One JSON request over Tauri's HTTP plugin, so the page CSP never sees the
 * call. Shared by the search adapters: a non-2xx answer becomes an error that
 * carries the provider's own message when it sends one. resilientFetch adds
 * the offline wait and transient retry; a 429 answer passes through as the
 * provider's quota response, never a connection wait. Every request carries
 * its own deadline so a hung provider cannot stall a fallback chain. */

import { resilientFetch } from "./model-run";

const REQUEST_TIMEOUT_MS = 30_000;

export const requestJson = async <T>(
  url: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: unknown;
    timeoutMs?: number;
  } = {},
): Promise<T> => {
  const hasBody = init.body !== undefined;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    init.timeoutMs ?? REQUEST_TIMEOUT_MS,
  );
  let res: Response;
  try {
    res = await resilientFetch(url, {
      method: init.method ?? (hasBody ? "POST" : "GET"),
      headers: {
        ...(hasBody ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
      ...(hasBody ? { body: JSON.stringify(init.body) } : {}),
      signal: controller.signal,
    });
  } catch (e) {
    if (controller.signal.aborted) throw new Error("request timeout");
    throw e;
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const parsed = (await res.json()) as {
        error?: string;
        message?: string;
        detail?: string | { error?: string };
      };
      // Tavily sends detail as a plain string, Firecrawl as an object.
      const message =
        parsed.error ??
        parsed.message ??
        (typeof parsed.detail === "string"
          ? parsed.detail
          : parsed.detail?.error);
      if (message) detail = `${detail}: ${message}`;
    } catch {
      // A non-JSON error body keeps the bare status.
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
};
