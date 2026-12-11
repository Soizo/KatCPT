/** The provider catalog: app state, not user data. Fetched on demand from
 * models.dev's open API, cached beside the sessions directory, with a
 * hand-curated seed in defaults.ts as the offline fallback. The store keeps
 * only the user's own choices (enabled providers, model toggles, keys). */

import { invoke } from "@tauri-apps/api/core";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { DEFAULT_CATALOG } from "./defaults";
import type { Provider, ProviderFormat } from "./user-data";
import { notifyCatalogChanged } from "./window-sync";

export type CatalogModel = {
  id: string;
  name: string;
  reasoning: boolean;
  /** Effort levels the model accepts; absent means no effort control. */
  efforts?: string[];
  toolCall: boolean;
  attachment: boolean;
  /** Input modalities the model reads, from models.dev's vocabulary. */
  inputs: string[];
  /** The model's input window; absent when the cache predates limits or the
   * provider does not publish one. */
  contextWindow?: number;
};

export type CatalogProvider = {
  /** models.dev id; custom entries use a user-chosen one. */
  id: string;
  name: string;
  format: ProviderFormat;
  /** Default endpoint; compatible entries without one need a user URL. */
  baseUrl?: string;
  doc?: string;
  /** Env var names the provider's key uses, shown as a hint only. */
  env: string[];
  models: CatalogModel[];
};

export type Catalog = { fetchedAt: number; providers: CatalogProvider[] };

const CATALOG_URL = "https://models.dev/api.json";

/** models.dev names the SDK package; only the big native dialects get their
 * own package, everything else rides openai-compatible with a base URL. */
const FORMATS: Record<string, ProviderFormat> = {
  "@ai-sdk/openai": "openai",
  "@ai-sdk/anthropic": "anthropic",
  "@ai-sdk/google": "google",
  "@ai-sdk/azure": "azure",
  "@ai-sdk/amazon-bedrock": "bedrock",
};

/** Well-known endpoints models.dev omits for providers it lists as native
 * SDKs but that also speak OpenAI-compatible. */
const ENDPOINTS: Record<string, string> = {
  groq: "https://api.groq.com/openai/v1",
  mistral: "https://api.mistral.ai/v1",
  xai: "https://api.x.ai/v1",
};

/** The slice of models.dev's JSON we read; everything else is ignored. */
type RawCatalog = Record<
  string,
  {
    name?: string;
    npm?: string;
    api?: string;
    doc?: string;
    env?: string[];
    models?: Record<
      string,
      {
        id?: string;
        name?: string;
        reasoning?: boolean;
        reasoning_options?: { type?: string; values?: string[] }[];
        tool_call?: boolean;
        attachment?: boolean;
        /** models.dev publishes the context/output ceilings as numbers. */
        limit?: { context?: number; output?: number };
        modalities?: { input?: string[]; output?: string[] };
      }
    >;
  }
>;

/** Chat models only: text in, text out. Embeddings, speech and image
 * generation would clutter a conversation picker. */
const isChatModel = (m: {
  modalities?: { input?: string[]; output?: string[] };
}): boolean =>
  !m.modalities ||
  (m.modalities.input?.includes("text") === true &&
    m.modalities.output?.includes("text") === true);

/** The input vocabulary models.dev uses today; anything else is dropped. */
const INPUT_MODALITIES = ["text", "image", "pdf", "video", "audio"] as const;

/** A chat model always reads text, so it is added back if an entry lost it. */
const knownInputs = (inputs: readonly string[] | undefined): string[] => {
  const known = (inputs ?? []).filter((input) =>
    (INPUT_MODALITIES as readonly string[]).includes(input),
  );
  return known.includes("text") ? known : ["text", ...known];
};

const mapCatalog = (raw: RawCatalog): CatalogProvider[] =>
  Object.entries(raw)
    .map(([id, p]) => {
      const models = Object.values(p.models ?? {})
        .filter(isChatModel)
        .map((m) => {
          const efforts = (m.reasoning_options ?? []).find(
            (o) => o.type === "effort",
          )?.values;
          return {
            id: m.id ?? "",
            name: m.name ?? m.id ?? "",
            reasoning: m.reasoning === true,
            ...(efforts?.length ? { efforts } : {}),
            toolCall: m.tool_call === true,
            attachment: m.attachment === true,
            inputs: knownInputs(m.modalities?.input),
            ...(typeof m.limit?.context === "number" && m.limit.context > 0
              ? { contextWindow: m.limit.context }
              : {}),
          };
        })
        .filter((m) => m.id.length > 0);
      const format = FORMATS[p.npm ?? ""] ?? "openai-compatible";
      const baseUrl = p.api ?? ENDPOINTS[id];
      return {
        id,
        name: p.name ?? id,
        format,
        ...(baseUrl ? { baseUrl } : {}),
        ...(p.doc ? { doc: p.doc } : {}),
        env: p.env ?? [],
        models,
      };
    })
    .filter((p) => p.models.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name));

let catalog: Catalog = { fetchedAt: 0, providers: DEFAULT_CATALOG };

const listeners = new Set<() => void>();
export const subscribeCatalog = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const emit = () => listeners.forEach((listener) => listener());

export const readCatalog = (): Catalog => catalog;

export type ModelCapabilities = {
  toolCall: boolean;
  attachment: boolean;
  inputs: string[];
  /** Absent for an unknown model so callers stay permissive; empty means the
   * model has no effort control. */
  efforts?: string[];
};

/** What the catalog says a model accepts. Unknown providers and models
 * (custom endpoints, Demo, a stale cache) stay permissive, exactly like the
 * pre-catalog behaviour: the catalog is a hint, not a gate. */
export const modelCapabilities = (
  providerId: string,
  modelId: string,
): ModelCapabilities => {
  const model = readCatalog()
    .providers.find((p) => p.id === providerId)
    ?.models.find((m) => m.id === modelId);
  if (!model)
    return { toolCall: true, attachment: true, inputs: ["text", "image"] };
  return {
    toolCall: model.toolCall,
    attachment: model.attachment,
    // Entries cached before modalities were mapped fall back to attachment.
    inputs: model.inputs?.length
      ? knownInputs(model.inputs)
      : model.attachment
        ? ["text", "image"]
        : ["text"],
    efforts: model.efforts ?? [],
  };
};

/** The model's published input window, or undefined for a custom model or a
 * cache written before limits were mapped. */
export const modelContextWindow = (
  providerId: string,
  modelId: string,
): number | undefined =>
  readCatalog()
    .providers.find((p) => p.id === providerId)
    ?.models.find((m) => m.id === modelId)?.contextWindow;

/** The model's display name for the `{{model}}` variable; an unknown model
 * (custom endpoint, Demo, stale cache) keeps its id. */
export const modelName = (providerId: string, modelId: string): string =>
  readCatalog()
    .providers.find((p) => p.id === providerId)
    ?.models.find((m) => m.id === modelId)?.name ?? modelId;

/** Restore the cached fetch at startup; the curated seed stands until then. */
export const loadCatalog = async (): Promise<void> => {
  const raw = await invoke<string | null>("load_model_catalog");
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw) as Catalog;
    if (Array.isArray(parsed.providers) && parsed.providers.length > 0) {
      catalog = parsed;
      emit();
    }
  } catch {
    // A torn cache file is app state, not user data: fall back silently.
  }
};

/** Fetch the live catalog and cache it; a failed fetch keeps the old one.
 * Concurrent callers share one in-flight fetch instead of bursting the API. */
let refreshing: Promise<Catalog> | null = null;
export const refreshCatalog = (): Promise<Catalog> => {
  refreshing ??= (async () => {
    const res = await tauriFetch(CATALOG_URL);
    if (!res.ok) throw new Error(`catalog fetch failed: ${res.status}`);
    const providers = mapCatalog((await res.json()) as RawCatalog);
    if (providers.length === 0)
      throw new Error("catalog fetch came back empty");
    catalog = { fetchedAt: Date.now(), providers };
    emit();
    // The cache is a convenience; losing it only costs one extra fetch.
    try {
      await invoke("save_model_catalog", { contents: JSON.stringify(catalog) });
      notifyCatalogChanged();
    } catch (e) {
      console.error("save model catalog failed", e);
    }
    return catalog;
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
};

/** List the endpoint's model ids in the provider's own dialect. Azure and
 * Bedrock deployments are named by the user, so they have no list call. */
export const fetchProviderModels = async (
  provider: Provider,
  key: string,
): Promise<string[]> => {
  let url: string;
  let headers: Record<string, string>;
  switch (provider.format) {
    case "anthropic":
      url = `${provider.baseUrl ?? "https://api.anthropic.com"}/v1/models`;
      headers = { "x-api-key": key, "anthropic-version": "2023-06-01" };
      break;
    case "google":
      url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`;
      headers = {};
      break;
    case "azure":
    case "bedrock":
      throw new Error("no model list for this format");
    default: {
      const base =
        provider.baseUrl ??
        (provider.format === "openai"
          ? "https://api.openai.com/v1"
          : undefined);
      if (!base) throw new Error("base URL required");
      url = `${base.replace(/\/$/, "")}/models`;
      headers = { Authorization: `Bearer ${key}` };
    }
  }
  const res = await tauriFetch(url, { headers });
  if (!res.ok) throw new Error(`model list failed: ${res.status}`);
  const body = (await res.json()) as {
    data?: { id?: string }[];
    models?: { name?: string }[];
  };
  const ids =
    provider.format === "google"
      ? (body.models ?? []).map((m) => (m.name ?? "").replace(/^models\//, ""))
      : (body.data ?? []).map((m) => m.id ?? "");
  return ids.filter((id) => id.length > 0);
};
