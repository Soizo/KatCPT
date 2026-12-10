/** Provider, model and key resolution shared by the chat run and the
 * background helpers; neutral ground so no wrapper imports the runtime back. */

import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createAzure } from "@ai-sdk/azure";
import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { isOnline, setActivity, waitForOnline } from "./connection";
import { demoModel } from "./demo-provider";
import i18n from "./i18n";
import { isTransientError } from "./run-errors";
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

/** Transient send failures retry a few times with a short backoff; while the
 * machine is offline the attempt waits for the connection instead, so a run
 * pauses and resumes on its own. An abort is the user's choice and never
 * retries or waits. */
export const resilientFetch = (async (
  input: RequestInfo | URL,
  init?: RequestInit,
) => {
  for (let attempt = 0; ; attempt++) {
    try {
      if (!isOnline()) {
        setActivity("waiting");
        try {
          await waitForOnline(init?.signal);
        } finally {
          setActivity("idle");
        }
      }
      return await tauriFetch(
        input as string,
        init as Parameters<typeof tauriFetch>[1],
      );
    } catch (error) {
      if (init?.signal?.aborted) throw error;
      if (error instanceof Error && error.name === "AbortError") throw error;
      if (attempt >= 2 || !isTransientError(error)) throw error;
      setActivity("retrying");
      try {
        await backoff(400 * (attempt + 1), init?.signal);
      } finally {
        setActivity("idle");
      }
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
