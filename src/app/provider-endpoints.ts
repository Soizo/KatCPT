/** Shared version-root base URLs and model-list requests so chat and model
 * listing resolve a provider's endpoint identically, with keys only in
 * headers or on the intended origin. Pure: no runtime or catalog imports. */

import type { Provider } from "./user-data";

export const DEFAULT_BASE_URLS = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  google: "https://generativelanguage.googleapis.com/v1beta",
} as const;

/** Strip trailing slashes so `${base}/...` never doubles the separator. */
export const normalizeBaseUrl = (baseUrl: string): string =>
  baseUrl.replace(/\/+$/, "");

/** Version root for chat and model-list calls. A custom baseUrl is already a
 * version root (never append another `/v1`); only an unset baseUrl falls back
 * to the dialect's official version root. */
export const providerBaseUrl = (
  provider: Pick<Provider, "format" | "baseUrl">,
): string | undefined => {
  const custom = provider.baseUrl?.trim();
  if (custom) return normalizeBaseUrl(custom);
  switch (provider.format) {
    case "openai":
      return DEFAULT_BASE_URLS.openai;
    case "anthropic":
      return DEFAULT_BASE_URLS.anthropic;
    case "google":
      return DEFAULT_BASE_URLS.google;
    default:
      return undefined;
  }
};

/** Model-list endpoint and auth headers in the provider's dialect. Keys go
 * in headers (Google's `x-goog-api-key`), never in the URL query. */
export const modelListRequest = (
  provider: Pick<Provider, "format" | "baseUrl">,
  key: string,
): { url: string; headers: Record<string, string> } => {
  switch (provider.format) {
    case "anthropic":
      return {
        url: `${providerBaseUrl(provider)}/models`,
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
      };
    case "google":
      return {
        url: `${providerBaseUrl(provider)}/models`,
        headers: { "x-goog-api-key": key },
      };
    case "azure":
    case "bedrock":
      throw new Error("no model list for this format");
    default: {
      const base = providerBaseUrl(provider);
      if (!base) throw new Error("base URL required");
      return {
        url: `${base}/models`,
        headers: { Authorization: `Bearer ${key}` },
      };
    }
  }
};
