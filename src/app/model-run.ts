/** Provider, model and key resolution shared by the chat run and the
 * background helpers; neutral ground so no wrapper imports the runtime back. */

import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import type { LanguageModel } from "ai";
import { isOnline, setActivity, waitForOnline } from "./connection";
import { demoModel } from "./demo-provider";
import i18n from "./i18n";
import { isTransientError } from "./run-errors";
import { modelCapabilities } from "./model-catalog";
import { providerBaseUrl } from "./provider-endpoints";
import {
  getProviderKey,
  readProviders,
  rememberAgentModel,
  rememberSessionModel,
  type Provider,
} from "./user-data";

/** Effort and no-reasoning options ride in each provider dialect's own bag. */
export type ProviderOptionValue = import("ai").JSONValue;
export type ProviderOptions = Record<
  string,
  Record<string, ProviderOptionValue>
>;

/** AI SDK provider-options keys are the provider name in camelCase. */
export const providerOptionsKey = (id: string): string =>
  id.replace(/[-_]([a-z])/g, (_, letter: string) => letter.toUpperCase());

const isDeepSeek = (provider: Provider): boolean =>
  provider.id === "deepseek" ||
  (provider.baseUrl ?? "").includes("deepseek.com");

/** "No reasoning" is an explicit switch, not an omitted effort. Each dialect
 * spells it differently; DeepSeek's official OpenAI-compatible API takes the
 * thinking toggle that OpenCode sends. Background calls use this too so a
 * summary never waits on a model's default reasoning. */
export const noReasoningOptions = (provider: Provider): ProviderOptions => {
  switch (provider.format) {
    case "openai":
      return { openai: { reasoningEffort: "none" } };
    case "azure":
      return { azure: { reasoningEffort: "none" } };
    case "anthropic":
      return { anthropic: { thinking: { type: "disabled" } } };
    case "google":
      return { google: { thinkingConfig: { thinkingBudget: 0 } } };
    case "openai-compatible":
      return {
        [providerOptionsKey(provider.id)]: isDeepSeek(provider)
          ? { thinking: { type: "disabled" } }
          : { reasoningEffort: "none" },
      };
    default:
      return {};
  }
};

/** The picker's registered context, or the stored fallback when the caller
 * has no picker. `modelName` covers contexts that only name the model. */
export type ModelRunConfig = {
  providerId?: string;
  modelId?: string;
  modelName?: string;
  reasoningEffort?: string;
};

/** A backoff that a Stop can interrupt: the run ends at the abort instead of
 * sleeping through it and retrying a request nobody wants anymore. */
const backoff = (ms: number, signal?: AbortSignal | null): Promise<void> =>
  new Promise((resolve, reject) => {
    const fail = () => {
      const error = new Error("The operation was aborted.");
      error.name = "AbortError";
      reject(error);
    };
    if (signal?.aborted) {
      fail();
      return;
    }
    const timer = setTimeout(() => done(), ms);
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      fail();
    };
    const done = () => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

/** A probe gets its own short deadline so one hung socket cannot stall the
 * shared wait loop; the caller's abort still wins over the deadline. Probes
 * are always side-effect-free HEAD requests against the target origin, never
 * the caller's business request, and their response is never returned. */
const PROBE_TIMEOUT_MS = 10_000;
const probeFetch = async (
  url: string,
  signal?: AbortSignal | null,
): Promise<Response> => {
  const controller = new AbortController();
  if (signal?.aborted) controller.abort();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    return await tauriFetch(url, {
      method: "HEAD",
      signal: controller.signal,
    } as Parameters<typeof tauriFetch>[1]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
};

const requestOrigin = (input: RequestInfo | URL): string => {
  const raw =
    typeof Request !== "undefined" && input instanceof Request
      ? input.url
      : String(input);
  try {
    return new URL(raw).origin;
  } catch {
    return raw;
  }
};

const isAbortError = (error: unknown): boolean =>
  error instanceof Error && error.name === "AbortError";

/** Single fetch owner for HTTP status retries is the AI SDK. GET/HEAD may
 * retry transport failures a few times; non-idempotent POST never replays a
 * request that may have reached the server. Only when offline BEFORE the
 * first send do we probe with HEAD and then send once. A probe response never
 * substitutes for the business response. */
export const resilientFetch = (async (
  input: RequestInfo | URL,
  init?: RequestInit,
) => {
  const origin = requestOrigin(input);
  const method = (
    init?.method ??
    (typeof Request !== "undefined" && input instanceof Request
      ? input.method
      : "GET")
  ).toUpperCase();
  const idempotent = method === "GET" || method === "HEAD";
  const sendOriginal = () =>
    tauriFetch(input as string, init as Parameters<typeof tauriFetch>[1]);

  const probe = async (): Promise<boolean> => {
    try {
      await probeFetch(origin, init?.signal);
      return true;
    } catch (error) {
      if (init?.signal?.aborted) throw error;
      // The probe's own deadline is a transient failure, not a user abort.
      if (isAbortError(error)) return false;
      if (!isTransientError(error)) throw error;
      return false;
    }
  };
  const recover = async (): Promise<Response> => {
    setActivity("waiting");
    try {
      await waitForOnline(init?.signal, probe);
    } finally {
      setActivity("idle");
    }
    // Outside any retry loop: exactly one business send per recovery.
    return sendOriginal();
  };

  if (!isOnline()) return recover();
  if (!idempotent) {
    // Once sent, a POST transport failure is ambiguous: the server may still
    // be generating and billing. Never replay it here; surface the error.
    return sendOriginal();
  }

  for (let attempt = 0; ; attempt++) {
    if (!isOnline()) return recover();
    let failure: unknown;
    try {
      return await sendOriginal();
    } catch (error) {
      failure = error;
    }
    if (
      init?.signal?.aborted ||
      isAbortError(failure) ||
      !isTransientError(failure)
    )
      throw failure;
    if (attempt >= 2) return recover();
    setActivity("retrying");
    try {
      await backoff(400 * (attempt + 1), init?.signal);
    } finally {
      setActivity("idle");
    }
  }
}) as typeof globalThis.fetch;

/** The native dialects' default API origins; a custom base URL always wins.
 * Bedrock's base-URL field carries the region, not a URL. */
const providerOrigin = (provider: Provider): string => {
  if (provider.format === "bedrock")
    return `https://bedrock-runtime.${provider.baseUrl ?? "us-east-1"}.amazonaws.com`;
  if (provider.baseUrl) {
    try {
      return new URL(provider.baseUrl).origin;
    } catch {
      return "";
    }
  }
  switch (provider.format) {
    case "openai":
      return "https://api.openai.com";
    case "anthropic":
      return "https://api.anthropic.com";
    case "google":
      return "https://generativelanguage.googleapis.com";
    default:
      return "";
  }
};

/** A mid-stream resume waits for the provider's own origin to answer again:
 * any HTTP status proves the path works, only a transport failure means the
 * connection is still down. Rides the shared loop, so waiters share one tick. */
export const providerConnectionProbe =
  (provider: Provider) => async (): Promise<boolean> => {
    const origin = providerOrigin(provider);
    if (!origin) return true;
    try {
      await probeFetch(origin);
      return true;
    } catch {
      return false;
    }
  };

/** One LanguageModel per run, in the provider's own dialect; each dialect's
 * SDK chunk loads on demand. HTTP goes
 * through Tauri's plugin so CORS never applies; the key is read from the
 * keychain once per process and held in the command layer's cache. */
export const modelFor = async (
  provider: Provider,
  modelId: string,
  key: string | undefined,
): Promise<LanguageModel> => {
  const fetch = resilientFetch;
  const baseURL = providerBaseUrl(provider);
  switch (provider.format) {
    case "openai": {
      const { createOpenAI } = await import("@ai-sdk/openai");
      return createOpenAI({
        apiKey: key,
        ...(baseURL ? { baseURL } : {}),
        fetch,
      })(modelId);
    }
    case "anthropic": {
      const { createAnthropic } = await import("@ai-sdk/anthropic");
      return createAnthropic({
        apiKey: key,
        ...(baseURL ? { baseURL } : {}),
        fetch,
      })(modelId);
    }
    case "google": {
      const { createGoogleGenerativeAI } = await import("@ai-sdk/google");
      return createGoogleGenerativeAI({
        apiKey: key,
        ...(baseURL ? { baseURL } : {}),
        fetch,
      })(modelId);
    }
    case "azure": {
      if (!baseURL)
        throw new Error(i18n.t("runtime.noUrl", { provider: provider.name }));
      const { createAzure } = await import("@ai-sdk/azure");
      return createAzure({ apiKey: key, baseURL, fetch })(modelId);
    }
    case "bedrock": {
      const { createAmazonBedrock } = await import("@ai-sdk/amazon-bedrock");
      // The base-URL field carries the AWS region for this dialect.
      return createAmazonBedrock({
        region: baseURL ?? "us-east-1",
        apiKey: key,
        fetch,
      })(modelId);
    }
    case "demo":
      return demoModel(modelId) as unknown as LanguageModel;
    default: {
      if (!baseURL)
        throw new Error(i18n.t("runtime.noUrl", { provider: provider.name }));
      const { createOpenAICompatible } =
        await import("@ai-sdk/openai-compatible");
      return createOpenAICompatible({
        name: provider.id,
        baseURL,
        apiKey: key,
        fetch,
        // Compatible providers that accept image tool results (DashScope's
        // compatible mode among them) take a content array with image_url.
        // Without this, the SDK JSON-stringifies the content parts, which
        // turns a base64 image into millions of text tokens.
        supportsMultiPartToolContent: true,
      })(modelId);
    }
  }
};

/** Resolve the provider, model and key the same way for a chat run and for a
 * background summary. Only a chat run remembers the model on the session. */
export const resolveModel = async (
  config: ModelRunConfig | undefined,
  rememberThreadId?: string,
  rememberAgentId?: string,
) => {
  const providerId = config?.providerId ?? readProviders()[0]?.id;
  const pickedModelId = config?.modelId ?? config?.modelName;
  // The session reopens on whatever it last ran, Demo included.
  if (rememberThreadId && pickedModelId) {
    const selection = {
      value: `${providerId}/${pickedModelId}`,
      ...(config?.reasoningEffort
        ? { effort: config.reasoningEffort }
        : undefined),
    };
    void rememberSessionModel(rememberThreadId, selection, rememberAgentId);
    // The agent remembers it too, so a new session with no default reopens on
    // the last-used model rather than the first in the list.
    rememberAgentModel(rememberAgentId, selection);
  }
  const provider = readProviders().find((p) => p.id === providerId);
  if (!provider || !provider.enabled)
    throw new Error(i18n.t("runtime.noProvider", { provider: providerId }));
  const modelId = pickedModelId ?? provider.models.find((m) => m.enabled)?.id;
  if (!modelId)
    throw new Error(i18n.t("runtime.noModel", { provider: provider.name }));
  const capabilities = modelCapabilities(providerId, modelId);
  const key = provider.keyRef
    ? ((await getProviderKey(provider.keyRef)) ?? undefined)
    : undefined;
  return { provider, modelId, key, capabilities };
};
