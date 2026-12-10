/** Provider, model and key resolution shared by the chat run and the
 * background helpers; neutral ground so no wrapper imports the runtime back. */

import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createAzure } from "@ai-sdk/azure";
import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { demoModel } from "./demo-provider";
import { errorMessage } from "./error-message";
import i18n from "./i18n";
import { modelCapabilities } from "./model-catalog";
import {
  getProviderKey,
  readProviders,
  rememberSessionModel,
  type Provider,
} from "./user-data";

/** The picker's registered context, or the stored fallback when the caller
 * has no picker. `modelName` covers contexts that only name the model. */
export type ModelRunConfig = {
  providerId?: string;
  modelId?: string;
  modelName?: string;
  reasoningEffort?: string;
};

/** A transport-level send failure (a stale pooled connection the server
 * closed, a reset, a brief network drop) surfaces as "error sending request";
 * a fresh attempt usually succeeds. Retry those a few times with a short
 * backoff before giving up. An abort is the user's choice and never retries. */
const TRANSIENT_SEND =
  /error sending request|connection (closed|reset|refused)|broken pipe|socket hang up|network|timed out|ECONNRESET|EPIPE/i;

export const resilientFetch = (async (
  input: RequestInfo | URL,
  init?: RequestInit,
) => {
  for (let attempt = 0; ; attempt++) {
    try {
      return await tauriFetch(
        input as string,
        init as Parameters<typeof tauriFetch>[1],
      );
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") throw error;
      if (attempt >= 2 || !TRANSIENT_SEND.test(errorMessage(error)))
        throw error;
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
}) as typeof globalThis.fetch;

/** One LanguageModel per run, in the provider's own dialect. HTTP goes
 * through Tauri's plugin so CORS never applies; the key is read from the
 * keychain once per process and held in the command layer's cache. */
export const modelFor = (
  provider: Provider,
  modelId: string,
  key: string | undefined,
) => {
  const fetch = resilientFetch;
  const baseURL = provider.baseUrl;
  switch (provider.format) {
    case "openai":
      return createOpenAI({
        apiKey: key,
        ...(baseURL ? { baseURL } : {}),
        fetch,
      })(modelId);
    case "anthropic":
      return createAnthropic({
        apiKey: key,
        ...(baseURL ? { baseURL } : {}),
        fetch,
      })(modelId);
    case "google":
      return createGoogleGenerativeAI({
        apiKey: key,
        ...(baseURL ? { baseURL } : {}),
        fetch,
      })(modelId);
    case "azure":
      if (!baseURL)
        throw new Error(i18n.t("runtime.noUrl", { provider: provider.name }));
      return createAzure({ apiKey: key, baseURL, fetch })(modelId);
    case "bedrock":
      // The base-URL field carries the AWS region for this dialect.
      return createAmazonBedrock({
        region: baseURL ?? "us-east-1",
        apiKey: key,
        fetch,
      })(modelId);
    case "demo":
      return demoModel(modelId);
    default:
      if (!baseURL)
        throw new Error(i18n.t("runtime.noUrl", { provider: provider.name }));
      return createOpenAICompatible({
        name: provider.id,
        baseURL,
        apiKey: key,
        fetch,
      })(modelId);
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
  if (rememberThreadId && pickedModelId)
    void rememberSessionModel(
      rememberThreadId,
      {
        value: `${providerId}/${pickedModelId}`,
        ...(config?.reasoningEffort
          ? { effort: config.reasoningEffort }
          : undefined),
      },
      rememberAgentId,
    );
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
