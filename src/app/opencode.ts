import { invoke } from "@tauri-apps/api/core";
import i18n from "./i18n";

/** The managed instance's whole config: keyless Exa search, and the one
 * headless permission it needs. Work mode grows this file later. */
const CONFIG = JSON.stringify(
  {
    $schema: "https://opencode.ai/config.json",
    websearch: { provider: "exa" },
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
    if (status === 200) {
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

/** The search RPC: one POST, sources with content for the model. */
export const searchWeb = async (query: string): Promise<WebSource[]> => {
  const { port, password } = await ensureInstance();
  const raw = await invoke<string>("opencode_search", {
    port,
    password,
    query,
  });
  const json = JSON.parse(raw) as {
    data?: { results?: { url: string; title?: string; content?: string }[] };
  };
  return (json.data?.results ?? []).map((r) => ({
    title: r.title ?? r.url,
    url: r.url,
    domain: new URL(r.url).hostname,
    content: r.content ?? "",
  }));
};
