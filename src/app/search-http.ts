/** One JSON request over Tauri's HTTP plugin, so the page CSP never sees the
 * call. Shared by the search adapters: a non-2xx answer becomes an error that
 * carries the provider's own message when it sends one. resilientFetch adds
 * the offline wait and transient retry; a 429 answer passes through as the
 * provider's quota response, never a connection wait. */

import { resilientFetch } from "./model-run";

export const requestJson = async <T>(
  url: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {},
): Promise<T> => {
  const hasBody = init.body !== undefined;
  const res = await resilientFetch(url, {
    method: init.method ?? (hasBody ? "POST" : "GET"),
    headers: {
      ...(hasBody ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
    ...(hasBody ? { body: JSON.stringify(init.body) } : {}),
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const parsed = (await res.json()) as {
        error?: string;
        message?: string;
        detail?: { error?: string };
      };
      const message = parsed.error ?? parsed.message ?? parsed.detail?.error;
      if (message) detail = `${detail}: ${message}`;
    } catch {
      // A non-JSON error body keeps the bare status.
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
};
