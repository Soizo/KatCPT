import { invoke } from "@tauri-apps/api/core";
import i18n from "./i18n";

/** The one search provider the managed instance offers; keyless Exa. */
export const SEARCH_PROVIDER = "exa";

/** The non-200 body a search gets while the registry is still filling. */
const PROVIDER_NOT_FOUND = "websearch_provider_not_found";

/** The managed instance's whole config: keyless Exa search, and the one
 * headless permission it needs. Work mode grows this file later. */
const CONFIG = JSON.stringify(
  {
    $schema: "https://opencode.ai/config.json",
    websearch: { provider: SEARCH_PROVIDER },
    permissions: [{ action: "websearch", resource: "*", effect: "allow" }],
  },
  null,
  2,
);

/** A source as the model reads it and the element shows it. */
export type WebSource = {
  title: string;
  domain: string;
  url: string;
  content: string;
};

let instance: { port: number; password: string } | null = null;
let starting: Promise<{ port: number; password: string }> | null = null;
let available: boolean | null = null;

/** Whether the OpenCode CLI exists at all; the menu explains a missing one. */
export const opencodeAvailable = async (): Promise<boolean> => {
  if (available === null)
    available = await invoke<boolean>("opencode_available");
  return available;
};

/** The provider registry lags the HTTP server; a search asked early fails. */
const providersReady = async (port: number, password: string) => {
  const [status, body] = await invoke<[number, string]>("opencode_providers", {
    port,
    password,
  }).catch(() => [0, ""] as [number, string]);
  if (status !== 200) return false;
  try {
    const json = JSON.parse(body) as { data?: { id?: string }[] };
    return (json.data ?? []).some((p) => p.id === SEARCH_PROVIDER);
  } catch {
    return false;
  }
};

const start = async () => {
  await invoke("save_opencode_config", { contents: CONFIG });
  // A living child keeps its original password; Rust hands it back.
  const [port, password] = await invoke<[number, string]>("opencode_start", {
    password: crypto.randomUUID(),
  });
  const info = { port, password };
  // First boot in a fresh location can take a while; poll until it answers.
  // Loopback rides a plain Rust socket: proxy env in the app process would
  // otherwise route 127.0.0.1 through a proxy and stall these requests.
  for (let i = 0; i < 120; i++) {
    const status = await invoke<number>("opencode_info", {
      port,
      password,
    }).catch(() => 0);
    // The server answers before search providers register; a search in that
    // gap fails with provider-not-found, so readiness needs both signals.
    if (status === 200 && (await providersReady(port, password))) {
      instance = info;
      return info;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(i18n.t("search.noInstance"));
};

/** One instance per app run, started lazily by the first search. */
export const ensureInstance = () => {
  if (instance) return Promise.resolve(instance);
  starting ??= start().finally(() => {
    starting = null;
  });
  return starting;
};

/** One search POST against the managed instance. */
const requestSearch = async (query: string): Promise<[number, string]> => {
  const { port, password } = await ensureInstance();
  return invoke<[number, string]>("opencode_search", {
    port,
    password,
    query,
    providerId: SEARCH_PROVIDER,
  });
};

/** The search RPC: one POST, sources with content for the model. */
export const searchWeb = async (query: string): Promise<WebSource[]> => {
  let response: [number, string];
  try {
    response = await requestSearch(query);
  } catch {
    // A transport failure means the child may have died (a dev watcher can
    // orphan it), so respawn once; a second rejection propagates.
    instance = null;
    response = await requestSearch(query);
  }
  // A provider-not-found means the registry lagged a healthy instance, so
  // one retry covers it; any other non-200 is the provider failing.
  if (response[0] !== 200 && response[1].includes(PROVIDER_NOT_FOUND)) {
    await new Promise((resolve) => setTimeout(resolve, 750));
    response = await requestSearch(query);
  }
  const [status, body] = response;
  // A non-200 is the provider failing, not the instance: no respawn.
  if (status !== 200) throw new Error(body);
  const json = JSON.parse(body) as {
    data?: { results?: { url: string; title?: string; content?: string }[] };
  };
  return (json.data?.results ?? []).map((r) => ({
    title: r.title ?? r.url,
    url: r.url,
    domain: new URL(r.url).hostname,
    content: r.content ?? "",
  }));
};
