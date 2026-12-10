/** The user's own store, hierarchical: user profiles contain agents, agents
 * own sessions, preferences and provider entries live on the profile; the
 * keys themselves stay in the OS keychain, the YAML holds references only.
 * Preferences are user-editable YAML (`user-data.yaml`); each agent owns a
 * folder (`agents/<id>/agent.yaml`, `system.txt`, `sessions/<id>/…`), so the
 * persona is a plain text file the user can edit and sessions sit under their
 * agent. The Rust side (src-tauri) only moves bytes; this module parses,
 * validates and caches it. Software seeds live in defaults.ts. The app body
 * keeps no user state of its own; every read and write goes through this
 * module. */

import { invoke } from "@tauri-apps/api/core";
import { parse, stringify } from "yaml";
import { LOCALES, type Locale } from "./i18n";
import {
  DEFAULT_REMINDER,
  isDefaultTemplate,
  normalizeTemplate,
  type PromptTemplate,
} from "./prompt-template";
import { normalizeShortcuts, type Shortcuts } from "./shortcuts";
import {
  normalizeAgentTools as cleanAgentTools,
  type AgentTools,
} from "./tool-registry";
import {
  notifySessionMessagesChanged,
  notifySessionMetaChanged,
  notifyUserDataChanged,
} from "./window-sync";
import {
  DEFAULT_AGENT_CONNECTORS,
  DEFAULT_AGENT_TOOLS,
  DEFAULT_PREFS,
  DEMO_PROVIDER,
  DEV_BUILD,
  seed,
} from "./defaults";

export type Prefs = {
  /** Open the chat with the session list hidden. */
  sidebarCollapsed: boolean;
  /** Theme override; "system" follows the OS. */
  theme: "system" | "light" | "dark";
  /** UI locale; only English ships today. */
  language: Locale;
  /** Show the built-in Demo provider; on only in dev builds by default. */
  devMode: boolean;
  /** Compact a conversation automatically when its prompt outgrows the
   * working budget, instead of waiting for the model's hard window. */
  autoCompact: boolean;
  /** Rebindable app shortcuts, as canonical key combos. */
  shortcuts: Shortcuts;
  /** Background helpers that run outside a conversation. */
  services: {
    /** Names new sessions from their first exchange. */
    namer: {
      /** Automatically name every new session. */
      auto: boolean;
      /** Model used for titles; unset leaves the simple first-message title. */
      model?: ModelSelection;
    };
  };
  /** CLI connectors. The token itself lives in the OS keychain; the document
   * only remembers whether the connector is on. */
  connect: {
    /** GitHub through the gh CLI, with a read-only token. */
    github: {
      /** Offer the model the github tool. */
      enabled: boolean;
    };
  };
  /** CSS font-family stacks per slot; var() and local fonts allowed. */
  fonts: {
    sans: string;
    mono: string;
    serif: string;
    latex: string;
    emoji: string;
  };
};

/** assistant-ui's stored message repository, kept as plain YAML nodes so the
 * file stays hand-editable; the runtime's codec owns the inner shape. */
export type SessionRepository = {
  headId?: string | null;
  messages: {
    message: Record<string, unknown>;
    parentId: string | null;
    runConfig?: Record<string, unknown>;
  }[];
};

/** One session folder's metadata file, `…/sessions/<id>/session.json`. */
export type SessionMeta = {
  id: string;
  agentId: string;
  title: string;
  createdAt: number;
  updatedAt?: number;
  externalId?: string;
  custom?: Record<string, unknown>;
  formats?: string[];
  /** The model this session last ran; the picker reopens on it. */
  model?: ModelSelection;
};

/** A picker choice: `providerId/modelId` plus the effort level, if any. */
export type ModelSelection = {
  value: string;
  effort?: string;
};

/** Per-agent switches for the tools the runtime may offer. */
export type { AgentTools };

/** Per-agent switches for connected CLIs; the profile still owns the
 * connection and its token. */
export type AgentConnectors = {
  github: boolean;
};

export type Agent = {
  id: string;
  name: string;
  /** Markdown persona, sent as the system message on every run. */
  systemPrompt?: string;
  /** Inner text repeated in a `<system-reminder>` on every user turn. An empty
   * string turns the reminder off; unset uses the built-in default. */
  reminder?: string;
  /** Optional TypeScript variable script; empty means no script. */
  variables?: string;
  /** Regex placeholders shared by the persona and the reminder. */
  template?: PromptTemplate;
  /** What new sessions of this agent start on. */
  defaultModel?: ModelSelection;
  /** Which web tools this agent may use. */
  tools?: AgentTools;
  /** Which connected CLIs this agent may use. */
  connectors?: AgentConnectors;
  /** Reopened on launch; cleared when the user starts a fresh session. */
  activeSessionId?: string;
};

/** What `agents/<id>/agent.yaml` holds: everything but the persona, reminder
 * and optional script, which live beside it as text files. The id is the
 * folder name. */
type AgentDoc = {
  name: string;
  template?: PromptTemplate;
  /** True when `reminders.txt` is the full text, tags included. Absent on
   * folders written before the tag became editable; those are wrapped once. */
  reminderTagged?: boolean;
  defaultModel?: ModelSelection;
  tools?: AgentTools;
  connectors?: AgentConnectors;
  activeSessionId?: string;
};

/** Request dialects the runtime can speak; most catalog providers ride
 * openai-compatible with a base-URL override. */
export const PROVIDER_FORMATS = [
  "openai",
  "openai-compatible",
  "anthropic",
  "google",
  "azure",
  "bedrock",
  "demo",
] as const;
export type ProviderFormat = (typeof PROVIDER_FORMATS)[number];

/** One model entry on a provider; the catalog supplies names and
 * capabilities, the store keeps only the user's own choices. */
export type ProviderModel = {
  id: string;
  enabled: boolean;
};

/** One configured provider on the profile. The key itself lives in the OS
 * keychain; keyRef is the reference the thin commands resolve. */
export type Provider = {
  /** Catalog id (models.dev), or a user-chosen id for custom entries. */
  id: string;
  name: string;
  format: ProviderFormat;
  baseUrl?: string;
  keyRef?: string;
  enabled: boolean;
  models: ProviderModel[];
};

export type Profile = {
  id: string;
  name: string;
  prefs: Prefs;
  agents: Agent[];
  activeAgentId: string;
  providers: Provider[];
};

export type UserData = {
  profiles: Profile[];
  activeProfileId: string;
};

const META_FILE = "session.json";
const MESSAGES_FILE = "messages.jsonl";
const FORMATTED_FILE = "formatted.json";
const AGENT_DOC_FILE = "agent.yaml";
const AGENT_PROMPT_FILE = "system.txt";
const AGENT_REMINDER_FILE = "reminders.txt";
const AGENT_VARIABLES_FILE = "variables.ts";

/** The default reminder written by the previous single-brace build. Folders
 * that still hold it are moved to the double-brace default on load. */
const LEGACY_DEFAULT_REMINDER = `<system-reminder>
You are {name}. Follow the system instructions.
Reply in the user's language.
Stay focused on the original request.
Do not mention this reminder.
</system-reminder>`;

/** In-memory copy, loaded before the first render; writes flow through it. */
let cache: UserData = seed();
/** What the agent folders already hold, so a write touches only the agents
 * that changed and never clobbers a hand-edited persona. */
const persistedAgentDocs = new Map<string, string>();
const persistedPrompts = new Map<string, string>();
const persistedReminders = new Map<string, string>();
const persistedVariables = new Map<string, string>();
/** Session metadata index, scanned from the agent folders at startup and
 * reload. */
let sessions = new Map<string, SessionMeta>();
let sessionsLoaded = false;
/** Latest replayed transcripts for reads, plus what actually landed on
 * disk, so a flush only appends the events the disk is missing. */
const messageCache = new Map<string, SessionRepository>();
const persistedMessages = new Map<string, SessionRepository>();
/** Streaming growth (update-only diffs) coalesces on a trailing timer;
 * new messages and branch switches flush immediately. */
const UPDATE_FLUSH_MS = 500;
const flushTimers = new Map<string, ReturnType<typeof setTimeout>>();
const flushChains = new Map<string, Promise<void>>();

/** One line of a session transcript: the append-only log format agent CLIs
 * use for session history. `head` marks branch switches explicitly. */
type MessageLogEntry = {
  op: "append" | "update" | "head" | "delete";
  item?: SessionRepository["messages"][number];
  id?: string | null;
};

type StoredMessage = SessionRepository["messages"][number];

/** A File cannot round-trip through JSON: it lands as `{}`, which reads back
 * as a truthy non-Blob and makes the preview call createObjectURL on it. The
 * attachment's content already carries the data URL, so transcripts keep no
 * file reference, in either direction. */
const withoutAttachmentFiles = (item: StoredMessage): StoredMessage => {
  const attachments = (item.message as { attachments?: unknown }).attachments;
  if (!Array.isArray(attachments)) return item;
  let changed = false;
  const cleaned = attachments.map((attachment: unknown) => {
    if (typeof attachment !== "object" || attachment === null)
      return attachment;
    if (!("file" in attachment)) return attachment;
    changed = true;
    const { file: _file, ...rest } = attachment as { file: unknown };
    return rest;
  });
  if (!changed) return item;
  return { ...item, message: { ...item.message, attachments: cleaned } };
};

/** Old checkpoints stored the label in the message text. Normalize them on
 * read so cards and model history never show it again; the stored line can
 * stay as it was written. */
const LEGACY_CHECKPOINT_PREFIX = "Earlier conversation summary (compacted):";

/** Exported so the runtime's checkpoint reader strips the label identically. */
export const stripLegacyCheckpointPrefix = (text: string): string =>
  text.startsWith(LEGACY_CHECKPOINT_PREFIX)
    ? text.slice(LEGACY_CHECKPOINT_PREFIX.length).trimStart()
    : text;

const normalizeCheckpoint = (item: StoredMessage): StoredMessage => {
  const message = item.message as {
    metadata?: { custom?: Record<string, unknown> };
    content?: unknown;
  };
  const custom = message.metadata?.custom;
  if (!custom || custom.compacted !== true) return item;
  if (typeof custom.summary === "string") return item;
  if (!Array.isArray(message.content)) return item;

  let summary: string | undefined;
  const content = message.content.map((part: unknown) => {
    if (summary !== undefined) return part;
    if (typeof part !== "object" || part === null) return part;
    const text = (part as { type?: unknown; text?: unknown }).text;
    if (
      (part as { type?: unknown }).type !== "text" ||
      typeof text !== "string"
    )
      return part;
    summary = stripLegacyCheckpointPrefix(text);
    return { ...part, text: summary };
  });
  if (summary === undefined) return item;
  return {
    ...item,
    message: {
      ...message,
      content,
      metadata: {
        ...message.metadata,
        custom: { ...custom, summary },
      },
    },
  };
};

const replayMessageLog = (raw: string): SessionRepository => {
  const messages: SessionRepository["messages"] = [];
  const index = new Map<string, number>();
  const deleted = new Set<string>();
  let headId: string | null | undefined;
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    let entry: MessageLogEntry;
    try {
      entry = JSON.parse(line) as MessageLogEntry;
    } catch {
      continue; // torn tail from a crash mid-write; earlier lines stand
    }
    if (entry.op === "delete") {
      if (typeof entry.id === "string") deleted.add(entry.id);
      continue;
    }
    if (entry.op === "head") {
      headId = entry.id ?? null;
      continue;
    }
    const item = entry.item;
    const id = item?.message?.id;
    if (!item || typeof id !== "string" || deleted.has(id)) continue;
    const stored = normalizeCheckpoint(withoutAttachmentFiles(item));
    const at = index.get(id);
    if (at === undefined) {
      index.set(id, messages.length);
      messages.push(stored);
    } else {
      messages[at] = stored;
    }
    if (entry.op === "append") headId = id;
  }
  if (headId != null && deleted.has(headId)) headId = undefined;
  return {
    ...(headId !== undefined ? { headId } : {}),
    messages: deleted.size
      ? messages.filter((item) => !deleted.has(String(item.message.id)))
      : messages,
  };
};

/** True when the file exists but could not be read; the UI surfaces it. */
let loadFailed = false;
export const userDataLoadFailed = () => loadFailed;

/** True when the latest write attempt failed; the UI surfaces it. */
let saveFailed = false;
export const userDataSaveFailed = () => saveFailed;
const setSaveFailed = (failed: boolean) => {
  if (saveFailed === failed) return;
  saveFailed = failed;
  emit();
};

/** `agents/<id>/agent.yaml`: the id is the folder name, the persona lives in
 * `system.txt` next to it, the standing reminder in `reminders.txt`, and the
 * optional variable script in `variables.ts`. */
const agentDoc = (agent: Agent): AgentDoc => {
  const doc: AgentDoc = {
    name: agent.name,
    tools: { ...(agent.tools ?? DEFAULT_AGENT_TOOLS) },
    connectors: { ...(agent.connectors ?? DEFAULT_AGENT_CONNECTORS) },
  };
  if (agent.template && !isDefaultTemplate(agent.template))
    doc.template = agent.template;
  if (agent.reminder !== undefined) doc.reminderTagged = true;
  if (agent.defaultModel) doc.defaultModel = agent.defaultModel;
  if (agent.activeSessionId) doc.activeSessionId = agent.activeSessionId;
  return doc;
};

/** One line that captures everything an agent folder holds. */
const agentFingerprint = (agent: Agent): string =>
  JSON.stringify([
    agent.id,
    agent.name,
    agent.systemPrompt ?? "",
    agent.reminder ?? null,
    agent.variables ?? "",
    agent.template ?? null,
    agent.defaultModel ?? null,
    agent.tools ?? null,
    agent.connectors ?? null,
    agent.activeSessionId ?? null,
  ]);

/** The YAML keeps the profiles and the agent order; agent content and
 * sessions live in their folders. */
const documentOf = (data: UserData) => ({
  profiles: data.profiles.map(({ agents, ...profile }) => ({
    ...profile,
    agents: agents.map((a) => a.id),
  })),
  activeProfileId: data.activeProfileId,
});

const agentFolders = (data: UserData): Map<string, Agent> => {
  const found = new Map<string, Agent>();
  for (const profile of data.profiles)
    for (const agent of profile.agents) found.set(agent.id, agent);
  return found;
};

/** Write only the agent files that changed, then drop folders for agents that
 * left the list. The persona is a separate file, so a rename never rewrites
 * the text the user typed by hand. */
const syncAgentFolders = async (data: UserData): Promise<void> => {
  const wanted = agentFolders(data);
  for (const [id, agent] of wanted) {
    const doc = stringify(agentDoc(agent));
    if (persistedAgentDocs.get(id) !== doc) {
      await invoke("save_agent_file", {
        agent: id,
        name: AGENT_DOC_FILE,
        contents: doc,
      });
      persistedAgentDocs.set(id, doc);
    }
    const prompt = agent.systemPrompt ?? "";
    if (persistedPrompts.get(id) !== prompt) {
      await invoke("save_agent_file", {
        agent: id,
        name: AGENT_PROMPT_FILE,
        contents: prompt,
      });
      persistedPrompts.set(id, prompt);
    }
    const reminder = agent.reminder;
    if (reminder === undefined) {
      if (persistedReminders.has(id)) {
        await invoke("remove_agent_file", {
          agent: id,
          name: AGENT_REMINDER_FILE,
        });
        persistedReminders.delete(id);
      }
    } else if (persistedReminders.get(id) !== reminder) {
      await invoke("save_agent_file", {
        agent: id,
        name: AGENT_REMINDER_FILE,
        contents: reminder,
      });
      persistedReminders.set(id, reminder);
    }
    const variables = agent.variables;
    if (variables === undefined) {
      if (persistedVariables.has(id)) {
        await invoke("remove_agent_file", {
          agent: id,
          name: AGENT_VARIABLES_FILE,
        });
        persistedVariables.delete(id);
      }
    } else if (persistedVariables.get(id) !== variables) {
      await invoke("save_agent_file", {
        agent: id,
        name: AGENT_VARIABLES_FILE,
        contents: variables,
      });
      persistedVariables.set(id, variables);
    }
  }
  for (const id of [...persistedAgentDocs.keys()]) {
    if (wanted.has(id)) continue;
    await invoke("remove_agent", { agent: id });
    persistedAgentDocs.delete(id);
    persistedPrompts.delete(id);
    persistedReminders.delete(id);
    persistedVariables.delete(id);
  }
};

/** Serialize writes so a burst of setting changes cannot race on disk. Each
 * queued write serializes the cache when it runs, not when it is queued, so a
 * cross-window sync that lands first is part of what gets saved. */
let saving: Promise<unknown> = Promise.resolve();
const persist = () => {
  saving = saving
    .then(() => syncAgentFolders(cache))
    .then(() =>
      invoke("save_user_data", {
        contents: stringify(documentOf(cache)),
      }),
    )
    .then(() => {
      setSaveFailed(false);
      notifyUserDataChanged();
    })
    .catch((e) => {
      console.error("save_user_data failed", e);
      setSaveFailed(true);
    });
};

const THEMES = ["system", "light", "dark"] as const;

/** Providers predate nothing yet, but hand edits happen: malformed entries
 * break the file, unknown dialects and flags are repaired in normalize. */
const isValidProvider = (p: Provider): boolean =>
  !!p &&
  typeof p.id === "string" &&
  p.id.length > 0 &&
  typeof p.name === "string" &&
  Array.isArray(p.models) &&
  p.models.every((m) => !!m && typeof m.id === "string" && m.id.length > 0) &&
  new Set(p.models.map((m) => m.id)).size === p.models.length;

/** A YAML agent entry: an id in the folder layout, or the whole record from
 * the single-file era (rewritten into a folder on the next save). */
type RawAgent = Partial<Agent> & { id: string; name?: unknown };
type RawProfile = Omit<Profile, "agents"> & { agents: (string | RawAgent)[] };
type RawUserData = { profiles: RawProfile[]; activeProfileId: string };

/** Structural gate: anything malformed is a broken file, left untouched.
 * Semantic repairs (unknown pref values, dangling ids) happen in normalize. */
const isValid = (data: RawUserData | null): data is RawUserData =>
  !!data &&
  typeof data.activeProfileId === "string" &&
  Array.isArray(data.profiles) &&
  data.profiles.length > 0 &&
  data.profiles.every(
    (p) =>
      !!p &&
      typeof p.id === "string" &&
      p.id.length > 0 &&
      typeof p.name === "string" &&
      typeof p.activeAgentId === "string" &&
      Array.isArray(p.agents) &&
      p.agents.length > 0 &&
      p.agents.every((a) =>
        typeof a === "string"
          ? a.length > 0
          : !!a &&
            typeof a.id === "string" &&
            a.id.length > 0 &&
            (a.name === undefined || typeof a.name === "string"),
      ) &&
      new Set(p.agents.map((a) => (typeof a === "string" ? a : a.id))).size ===
        p.agents.length &&
      (p.providers === undefined ||
        (Array.isArray(p.providers) &&
          p.providers.every(isValidProvider) &&
          new Set(p.providers.map((x) => x.id)).size === p.providers.length)),
  );

/** Stored trees predate newer slots and may carry hand-edited values; fill
 * defaults and repair dangling references on every read. Pure: never mutate
 * the input, so writeUserData can diff it against cache. */
const cleanSelection = (value: unknown): ModelSelection | undefined => {
  const s = value as ModelSelection | undefined;
  if (!s || typeof s.value !== "string" || !s.value) return undefined;
  return typeof s.effort === "string"
    ? { value: s.value, effort: s.effort }
    : { value: s.value };
};

/** A missing connector block means the agent predates it, so it starts on. */
const normalizeAgentConnectors = (value: unknown): AgentConnectors => {
  const connectors = (value ?? {}) as Partial<AgentConnectors>;
  return {
    github:
      typeof connectors.github === "boolean"
        ? connectors.github
        : DEFAULT_AGENT_CONNECTORS.github,
  };
};

/** Service agents predate nothing yet, but a hand edit can still drop a key:
 * the Namer keeps its own switch and model. */
const normalizeServices = (value: unknown): Prefs["services"] => {
  const services = (value ?? {}) as Partial<Prefs["services"]>;
  const raw = (services.namer ?? {}) as Partial<Prefs["services"]["namer"]>;
  const namer: Prefs["services"]["namer"] = {
    auto:
      typeof raw.auto === "boolean"
        ? raw.auto
        : DEFAULT_PREFS.services.namer.auto,
  };
  const model = cleanSelection(raw.model);
  if (model) namer.model = model;
  return { namer };
};

/** A hand-edited connector flag falls back to off; the keychain remains the
 * source of truth for whether a token exists. */
const normalizeConnect = (value: unknown): Prefs["connect"] => {
  const connect = (value ?? {}) as Partial<Prefs["connect"]>;
  const github = (connect.github ?? {}) as Partial<Prefs["connect"]["github"]>;
  return {
    github: {
      enabled:
        typeof github.enabled === "boolean"
          ? github.enabled
          : DEFAULT_PREFS.connect.github.enabled,
    },
  };
};

/** `agent.yaml` is hand-editable, so a broken one falls back to the folder
 * id instead of dropping the agent the YAML still lists. */
const readAgentDoc = (raw: string | null): AgentDoc | null => {
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const doc = parsed as Partial<AgentDoc>;
  if (typeof doc.name !== "string") return null;
  const next: AgentDoc = {
    name: doc.name,
    tools: cleanAgentTools(doc.tools),
    connectors: normalizeAgentConnectors(doc.connectors),
  };
  if (doc.template) {
    const template = normalizeTemplate(doc.template);
    if (!isDefaultTemplate(template)) next.template = template;
  }
  if (typeof doc.reminderTagged === "boolean")
    next.reminderTagged = doc.reminderTagged;
  const model = cleanSelection(doc.defaultModel);
  if (model) next.defaultModel = model;
  if (typeof doc.activeSessionId === "string" && doc.activeSessionId)
    next.activeSessionId = doc.activeSessionId;
  return next;
};

/** Load each agent's folder. The single-file era's inline agents come back
 * as-is and are rewritten into folders on the next save. */
const hydrateAgents = async (
  data: RawUserData,
): Promise<{ data: UserData; rewrite: boolean }> => {
  let rewrite = false;
  const profiles = await Promise.all(
    data.profiles.map(async (profile) => {
      const agents = await Promise.all(
        profile.agents.map(async (entry): Promise<Agent> => {
          if (typeof entry !== "string") {
            rewrite = true;
            const agent: Agent = { id: entry.id, name: entry.name ?? entry.id };
            if (typeof entry.systemPrompt === "string")
              agent.systemPrompt = entry.systemPrompt;
            if (typeof entry.reminder === "string")
              agent.reminder = entry.reminder;
            if (typeof entry.variables === "string")
              agent.variables = entry.variables;
            const template = normalizeTemplate(entry.template);
            if (!isDefaultTemplate(template)) agent.template = template;
            const model = cleanSelection(entry.defaultModel);
            if (model) agent.defaultModel = model;
            if (entry.tools) agent.tools = cleanAgentTools(entry.tools);
            if (entry.connectors)
              agent.connectors = normalizeAgentConnectors(entry.connectors);
            if (typeof entry.activeSessionId === "string")
              agent.activeSessionId = entry.activeSessionId;
            return agent;
          }
          const [rawDoc, prompt, reminder, variables] = await Promise.all([
            invoke<string | null>("load_agent_file", {
              agent: entry,
              name: AGENT_DOC_FILE,
            }),
            invoke<string | null>("load_agent_file", {
              agent: entry,
              name: AGENT_PROMPT_FILE,
            }),
            invoke<string | null>("load_agent_file", {
              agent: entry,
              name: AGENT_REMINDER_FILE,
            }),
            invoke<string | null>("load_agent_file", {
              agent: entry,
              name: AGENT_VARIABLES_FILE,
            }),
          ]);
          const doc = readAgentDoc(rawDoc);
          const agent: Agent = { id: entry, name: doc?.name ?? entry };
          if (doc?.template) agent.template = doc.template;
          if (doc?.defaultModel) agent.defaultModel = doc.defaultModel;
          if (doc?.tools) agent.tools = doc.tools;
          if (doc?.connectors) agent.connectors = doc.connectors;
          if (doc?.activeSessionId) agent.activeSessionId = doc.activeSessionId;
          if (prompt) agent.systemPrompt = prompt;
          let migratedReminder = false;
          if (reminder !== null) {
            const source =
              reminder === LEGACY_DEFAULT_REMINDER
                ? DEFAULT_REMINDER
                : reminder;
            if (source !== reminder) {
              migratedReminder = true;
              rewrite = true;
            }
            if (doc?.reminderTagged === true) {
              agent.reminder = source;
            } else {
              // Folders written before the tag became editable hold inner text
              // only. Wrap once, then persist the marker so a later edit that
              // removes the tags is not wrapped again.
              if (source && !/<system-reminder\b/i.test(source)) {
                agent.reminder = `<system-reminder>\n${source}\n</system-reminder>`;
                migratedReminder = true;
              } else {
                agent.reminder = source;
              }
              rewrite = true;
            }
          }
          if (variables) agent.variables = variables;
          if (doc) {
            persistedAgentDocs.set(entry, stringify(doc));
            persistedPrompts.set(entry, prompt ?? "");
            if (reminder !== null && !migratedReminder)
              persistedReminders.set(entry, reminder);
            if (variables !== null) persistedVariables.set(entry, variables);
          }
          return agent;
        }),
      );
      return { ...profile, agents } as Profile;
    }),
  );
  return { data: { ...data, profiles } as UserData, rewrite };
};

const normalizeProviders = (providers: Provider[] | undefined): Provider[] =>
  (providers ?? []).map((provider) => {
    const next: Provider = {
      ...provider,
      format: PROVIDER_FORMATS.includes(provider.format)
        ? provider.format
        : "openai-compatible",
      enabled: typeof provider.enabled === "boolean" ? provider.enabled : true,
      models: provider.models.map((m) => ({
        ...m,
        enabled: typeof m.enabled === "boolean" ? m.enabled : true,
      })),
    };
    if (typeof next.baseUrl !== "string") delete next.baseUrl;
    if (typeof next.keyRef !== "string") delete next.keyRef;
    return next;
  });

const normalize = (data: UserData): UserData => {
  const profiles = data.profiles.map((profile) => {
    const prefs = { ...DEFAULT_PREFS, ...profile.prefs };
    if (!THEMES.includes(prefs.theme)) prefs.theme = DEFAULT_PREFS.theme;
    if (!LOCALES.some((l) => l.id === prefs.language))
      prefs.language = DEFAULT_PREFS.language;
    if (typeof prefs.sidebarCollapsed !== "boolean")
      prefs.sidebarCollapsed = DEFAULT_PREFS.sidebarCollapsed;
    if (typeof prefs.autoCompact !== "boolean")
      prefs.autoCompact = DEFAULT_PREFS.autoCompact;
    // Release builds never show the Demo, whatever a dev profile stored.
    prefs.devMode =
      DEV_BUILD && typeof prefs.devMode === "boolean"
        ? prefs.devMode
        : DEV_BUILD;
    prefs.shortcuts = normalizeShortcuts(prefs.shortcuts);
    prefs.services = normalizeServices(prefs.services);
    prefs.connect = normalizeConnect(prefs.connect);
    const fonts = { ...DEFAULT_PREFS.fonts, ...prefs.fonts };
    for (const key of Object.keys(
      DEFAULT_PREFS.fonts,
    ) as (keyof Prefs["fonts"])[])
      if (typeof fonts[key] !== "string") fonts[key] = DEFAULT_PREFS.fonts[key];
    prefs.fonts = fonts;
    const activeAgentId = profile.agents.some(
      (a) => a.id === profile.activeAgentId,
    )
      ? profile.activeAgentId
      : profile.agents[0].id;
    const agents = profile.agents.map((a) => {
      const next = { ...a };
      if (typeof next.systemPrompt !== "string") delete next.systemPrompt;
      if (typeof next.reminder !== "string") delete next.reminder;
      if (typeof next.variables !== "string") delete next.variables;
      const template = normalizeTemplate(next.template);
      if (isDefaultTemplate(template)) delete next.template;
      else next.template = template;
      const defaultModel = cleanSelection(next.defaultModel);
      if (defaultModel) next.defaultModel = defaultModel;
      else delete next.defaultModel;
      next.tools = cleanAgentTools(next.tools);
      next.connectors = normalizeAgentConnectors(next.connectors);
      return next;
    });
    return {
      ...profile,
      prefs,
      agents,
      activeAgentId,
      providers: normalizeProviders(profile.providers),
    };
  });
  const activeProfileId = profiles.some((p) => p.id === data.activeProfileId)
    ? data.activeProfileId
    : profiles[0].id;
  return { ...data, profiles, activeProfileId };
};

/** Views that mirror document state (e.g. the active agent) re-read on write. */
const listeners = new Set<() => void>();
export const subscribeUserData = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const emit = () => listeners.forEach((listener) => listener());

/** Single-file era embedded sessions move into the agent's session folder;
 * the first folder wins an id so session ids stay globally unique. */
const migrateSessions = async (data: UserData): Promise<boolean> => {
  let changed = false;
  for (const profile of data.profiles)
    for (const agent of profile.agents) {
      const legacy = agent as Agent & {
        sessions?: (Partial<SessionMeta> & {
          id: string;
          messages?: SessionRepository;
          formatted?: Record<string, unknown>;
        })[];
      };
      if (!legacy.sessions) continue;
      changed = true;
      const embedded = legacy.sessions;
      delete legacy.sessions;
      for (const session of embedded) {
        if (!session?.id || sessions.has(session.id)) continue;
        const { messages, formatted, ...meta } = session;
        await invoke("save_session_file", {
          agent: agent.id,
          session: session.id,
          name: META_FILE,
          contents: JSON.stringify({
            ...meta,
            id: session.id,
            agentId: agent.id,
            title: meta.title ?? "",
            createdAt: meta.createdAt ?? Date.now(),
          }),
        });
        if (messages)
          await invoke("append_session_file", {
            agent: agent.id,
            session: session.id,
            name: MESSAGES_FILE,
            contents:
              messages.messages
                .map((item) => JSON.stringify({ op: "append", item }))
                .join("\n") +
              (messages.headId
                ? `\n${JSON.stringify({ op: "head", id: messages.headId })}`
                : "") +
              "\n",
          });
        if (formatted)
          await invoke("save_session_file", {
            agent: agent.id,
            session: session.id,
            name: FORMATTED_FILE,
            contents: JSON.stringify(formatted),
          });
        sessions.set(session.id, {
          ...meta,
          id: session.id,
          agentId: agent.id,
          title: meta.title ?? "",
          createdAt: meta.createdAt ?? Date.now(),
        } as SessionMeta);
      }
    }
  return changed;
};

/** Flat `sessions/<id>` folders predate the agent folders; each one moves
 * under the agent its sidecar names, so history keeps its owner. */
const migrateSessionFolders = async (data: UserData): Promise<boolean> => {
  const legacy = (await invoke<string[] | null>("list_legacy_sessions")) ?? [];
  if (!legacy.length) return false;
  const known = new Set(
    data.profiles.flatMap((p) => p.agents.map((a) => a.id)),
  );
  let moved = false;
  for (const id of legacy) {
    const raw = await invoke<string | null>("load_legacy_session_file", {
      session: id,
      name: META_FILE,
    });
    if (!raw) continue;
    let agentId: unknown;
    try {
      agentId = (JSON.parse(raw) as { agentId?: unknown }).agentId;
    } catch {
      continue; // Hand-broken sidecar: leave it for the user to fix.
    }
    if (typeof agentId !== "string" || !known.has(agentId)) continue;
    await invoke("move_legacy_session", { agent: agentId, session: id });
    moved = true;
  }
  return moved;
};

/** Scan the session folders; a hand-broken folder is skipped, not deleted. */
const loadSessionIndex = async (): Promise<void> => {
  sessions = new Map();
  const pairs =
    (await invoke<[string, string][] | null>("list_sessions")) ?? [];
  for (const [agentId, id] of pairs) {
    const raw = await invoke<string | null>("load_session_file", {
      agent: agentId,
      session: id,
      name: META_FILE,
    });
    if (!raw) continue;
    try {
      const meta = JSON.parse(raw) as SessionMeta & { search?: unknown };
      if (
        meta?.id === id &&
        meta.agentId === agentId &&
        typeof meta.createdAt === "number"
      ) {
        // The session-level search flag predates per-agent tools; drop it.
        const { search: _search, ...rest } = meta;
        sessions.set(id, {
          ...rest,
          title: typeof meta.title === "string" ? meta.title : "",
          model: cleanSelection(meta.model),
        });
      }
    } catch {
      // Leave the folder untouched so the user can fix it.
    }
  }
  sessionsLoaded = true;
};

/** Preferences skips the index; the one place that needs it (removing an
 * agent, which reports the session count) asks for it here. */
export const ensureSessionIndex = async (): Promise<void> => {
  if (!sessionsLoaded) await loadSessionIndex();
};

/** Another window changed a session sidecar. Rescan once for a burst of
 * events; the session list and the open thread both listen to the emit. */
let refreshingSessions: Promise<void> | null = null;
export const refreshSessionIndex = (): Promise<void> => {
  refreshingSessions ??= loadSessionIndex()
    .then(() => emit())
    .finally(() => {
      refreshingSessions = null;
    });
  return refreshingSessions;
};

/** Load the YAML file once at startup; seed (or migrate) on first run. The
 * preferences window skips the session index: it never lists sessions, and
 * the chat window has already migrated them. It loads on demand instead. */
export const initUserData = async ({
  sessions: withSessions = true,
}: { sessions?: boolean } = {}): Promise<void> => {
  messageCache.clear();
  persistedMessages.clear();
  flushChains.clear();
  persistedAgentDocs.clear();
  persistedPrompts.clear();
  persistedReminders.clear();
  persistedVariables.clear();
  for (const id of [...flushTimers.keys()]) clearFlushTimer(id);
  const raw = await invoke<string | null>("load_user_data");
  if (raw === null) {
    cache = normalize(seed());
    persist();
  } else {
    let parsed: RawUserData | null = null;
    try {
      parsed = parse(raw) as RawUserData;
    } catch {
      // Hand-edited into invalid YAML; fall through to the seed below.
    }
    if (isValid(parsed)) {
      const hydrated = await hydrateAgents(parsed);
      cache = normalize(hydrated.data);
      loadFailed = false;
      // Inline agents of the single-file era move into their folders.
      if (hydrated.rewrite) persist();
    } else {
      // Leave a broken file untouched so the user can fix it; run on seeds
      // until an explicit in-app change writes a valid document over it.
      loadFailed = true;
      cache = seed();
    }
  }
  if (withSessions) {
    if (await migrateSessions(cache)) persist();
    if (await migrateSessionFolders(cache)) persist();
    await loadSessionIndex();
  }
};

export const readUserData = (): UserData => cache;

const agentsChanged = (a: UserData, b: UserData): boolean => {
  const left = agentFolders(a);
  const right = agentFolders(b);
  if (left.size !== right.size) return true;
  for (const [id, agent] of left) {
    const other = right.get(id);
    if (!other || agentFingerprint(other) !== agentFingerprint(agent))
      return true;
  }
  return false;
};

export const writeUserData = (data: UserData) => {
  const next = normalize(data);
  // Skip no-op writes (e.g. the mount-time prefs echo) so a broken file is
  // not clobbered before the user actually changes something.
  if (
    stringify(documentOf(next)) === stringify(documentOf(cache)) &&
    !agentsChanged(next, cache)
  )
    return;
  cache = next;
  loadFailed = false;
  // Agents that left the list take their session index entries with them.
  const known = new Set([...agentFolders(next).keys()]);
  for (const [id, meta] of sessions)
    if (!known.has(meta.agentId)) {
      sessions.delete(id);
      messageCache.delete(id);
      persistedMessages.delete(id);
      clearFlushTimer(id);
      flushChains.delete(id);
    }
  persist();
  emit();
};

/** Re-read the file and folders after the user edits them externally. */
export const reloadUserData = async (): Promise<void> => {
  const raw = await invoke<string | null>("load_user_data");
  let parsed: RawUserData | null = null;
  try {
    parsed = raw ? (parse(raw) as RawUserData) : null;
  } catch {
    // Hand-edited into invalid YAML; flagged below, file left untouched.
  }
  if (!isValid(parsed)) {
    loadFailed = true;
    emit();
    throw new Error("not a valid KatCPT data file");
  }
  persistedAgentDocs.clear();
  persistedPrompts.clear();
  persistedReminders.clear();
  persistedVariables.clear();
  const hydrated = await hydrateAgents(parsed);
  cache = normalize(hydrated.data);
  loadFailed = false;
  messageCache.clear();
  persistedMessages.clear();
  flushChains.clear();
  for (const id of [...flushTimers.keys()]) clearFlushTimer(id);
  if (hydrated.rewrite) persist();
  await loadSessionIndex();
  emit();
};

/** Re-read the YAML after the other window wrote it. This keeps session
 * message caches and in-flight flushes intact: the chat window may be
 * streaming while Preferences saves. It joins the write queue so a local
 * write is never overwritten by a read that started before it. */
export const syncUserDataFromDisk = (): Promise<void> => {
  const task = saving
    .then(async () => {
      const raw = await invoke<string | null>("load_user_data");
      if (raw === null) return;
      let parsed: RawUserData | null = null;
      try {
        parsed = parse(raw) as RawUserData;
      } catch {
        return;
      }
      if (!isValid(parsed)) {
        loadFailed = true;
        emit();
        return;
      }
      const hydrated = await hydrateAgents(parsed);
      cache = normalize(hydrated.data);
      loadFailed = false;
      const known = new Set([...agentFolders(cache).keys()]);
      for (const [id, meta] of sessions)
        if (!known.has(meta.agentId)) {
          sessions.delete(id);
          messageCache.delete(id);
          persistedMessages.delete(id);
          clearFlushTimer(id);
          flushChains.delete(id);
        }
      emit();
    })
    .catch((e) => {
      console.error("sync user data failed", e);
    });
  saving = task;
  return task;
};

export const userDataPath = () => invoke<string>("user_data_path");

export const revealUserData = () => invoke<void>("reveal_user_data");

/** YAML backup for the export save dialog: sessions fold back into one file
 * so a backup stays portable; the live store stays the source of truth. */
export const exportUserData = async (): Promise<string> => {
  const data = readUserData();
  const profiles = await Promise.all(
    data.profiles.map(async (profile) => ({
      ...profile,
      agents: await Promise.all(
        profile.agents.map(async (agent) => ({
          ...agent,
          sessions: await Promise.all(
            readSessions(agent.id).map(async (meta) => ({
              ...meta,
              messages: (await readSessionMessages(meta.id)) ?? undefined,
              formatted: (await readSessionFormatted(meta.id)) ?? undefined,
            })),
          ),
        })),
      ),
    })),
  );
  return stringify({ ...data, profiles });
};

const activeProfile = (data: UserData): Profile =>
  data.profiles.find((p) => p.id === data.activeProfileId) ?? data.profiles[0];

/** Writers build a new tree instead of mutating the cache: writeUserData
 * diffs next against cache, so an in-place mutation would always look like
 * a no-op and silently drop the write. */
const updateActiveProfile = (
  data: UserData,
  update: (profile: Profile) => Profile,
): UserData => {
  const active = activeProfile(data);
  return {
    ...data,
    profiles: data.profiles.map((p) => (p.id === active.id ? update(p) : p)),
  };
};

export const readPrefs = (): Prefs => activeProfile(readUserData()).prefs;

export const writePrefs = (prefs: Prefs) => {
  writeUserData(updateActiveProfile(readUserData(), (p) => ({ ...p, prefs })));
};

/** Picker-facing view of the active profile's agents. */
export type AgentState = { agents: Agent[]; activeAgentId: string };

export const readAgents = (): AgentState => {
  const profile = activeProfile(readUserData());
  return { agents: profile.agents, activeAgentId: profile.activeAgentId };
};

export const writeAgents = (state: AgentState) => {
  writeUserData(
    updateActiveProfile(readUserData(), (p) => ({
      ...p,
      agents: state.agents,
      activeAgentId: state.activeAgentId,
    })),
  );
};

/** The launch window's stored agent; extra windows keep their own. */
export const writeActiveAgent = (id: string) => {
  const state = readAgents();
  if (!state.agents.some((agent) => agent.id === id)) return;
  if (state.activeAgentId === id) return;
  writeAgents({ ...state, activeAgentId: id });
};

/** Delete an agent and its whole folder (persona and sessions); the last
 * agent cannot go, the app always needs one. */
export const removeAgent = async (id: string): Promise<void> => {
  const state = readAgents();
  const rest = state.agents.filter((a) => a.id !== id);
  if (rest.length === state.agents.length || !rest.length) return;
  writeAgents({
    agents: rest,
    activeAgentId:
      state.activeAgentId === id ? rest[0].id : state.activeAgentId,
  });
  try {
    await invoke("remove_agent", { agent: id });
  } catch (e) {
    console.error("remove agent folder failed", e);
    setSaveFailed(true);
  }
};

/** Rename an agent's id, taking its sessions' ownership with it; ids are
 * referenced by session sidecars, so they move together or not at all. */
export const renameAgentId = async (
  oldId: string,
  newId: string,
): Promise<void> => {
  const profile = activeProfile(readUserData());
  if (oldId === newId) return;
  if (!newId || profile.agents.some((a) => a.id === newId))
    throw new Error("agent id already taken");
  // Move the folder first: its doc and sessions travel together, and the
  // state write below then points at the folder that exists.
  await invoke("rename_agent", { from: oldId, to: newId });
  const doc = persistedAgentDocs.get(oldId);
  if (doc !== undefined) {
    persistedAgentDocs.delete(oldId);
    persistedAgentDocs.set(newId, doc);
  }
  const prompt = persistedPrompts.get(oldId);
  if (prompt !== undefined) {
    persistedPrompts.delete(oldId);
    persistedPrompts.set(newId, prompt);
  }
  const reminder = persistedReminders.get(oldId);
  if (reminder !== undefined) {
    persistedReminders.delete(oldId);
    persistedReminders.set(newId, reminder);
  }
  const variables = persistedVariables.get(oldId);
  if (variables !== undefined) {
    persistedVariables.delete(oldId);
    persistedVariables.set(newId, variables);
  }
  // Re-own the sessions before the state write, whose cleanup drops entries
  // whose agent no longer exists.
  const owned = readSessions(oldId);
  for (const session of owned)
    await writeSessionMeta({ ...session, agentId: newId });
  writeUserData(
    updateActiveProfile(readUserData(), (p) => ({
      ...p,
      agents: p.agents.map((a) => (a.id === oldId ? { ...a, id: newId } : a)),
      activeAgentId: p.activeAgentId === oldId ? newId : p.activeAgentId,
    })),
  );
};

/** The active profile's providers, plus the Demo while dev mode is on. Demo
 * is ephemeral: it never enters the document and is never editable. The view
 * stays referentially stable because store subscribers use it as a snapshot. */
let providersView:
  | {
      profile: Profile;
      devMode: boolean;
      value: Provider[];
    }
  | undefined;

export const readProviders = (): Provider[] => {
  const profile = activeProfile(readUserData());
  if (
    providersView &&
    providersView.profile === profile &&
    providersView.devMode === profile.prefs.devMode
  )
    return providersView.value;
  const value = profile.prefs.devMode
    ? [DEMO_PROVIDER, ...profile.providers]
    : profile.providers;
  providersView = { profile, devMode: profile.prefs.devMode, value };
  return value;
};

export const writeProviders = (providers: Provider[]) => {
  const configured = providers.filter((p) => p.format !== "demo");
  writeUserData(
    updateActiveProfile(readUserData(), (p) => ({
      ...p,
      providers: configured,
    })),
  );
};

/** Keychain references are path-safe names, scoped by profile so two
 * profiles can hold different keys for the same catalog provider. */
export const providerKeyRef = (providerId: string): string =>
  `provider-${activeProfile(readUserData()).id}-${providerId}`;

/** The key itself never enters the document or a transcript; these thin
 * wrappers move it between the UI and the OS keychain. */
export const setProviderKey = (reference: string, secret: string) =>
  invoke<void>("set_secret", { reference, secret });

export const hasProviderKey = (reference: string) =>
  invoke<boolean>("has_secret", { reference });

/** A masked prefix + last-four hint; the full key never reaches the webview
 * for display. */
export const providerKeyHint = (reference: string) =>
  invoke<string | null>("secret_hint", { reference });

export const getProviderKey = (reference: string) =>
  invoke<string | null>("get_secret", { reference });

export const removeProviderKey = (reference: string) =>
  invoke<void>("remove_secret", { reference });

/** Connector secrets are scoped like provider keys, so two profiles can use
 * different GitHub accounts. The token never enters the document. */
export const githubConnectRef = (): string =>
  `connect-${activeProfile(readUserData()).id}-github`;

export const setGithubConnectToken = (reference: string, secret: string) =>
  invoke<void>("set_secret", { reference, secret });

export const removeGithubConnectToken = (reference: string) =>
  invoke<void>("remove_secret", { reference });

const findAgent = (data: UserData, agentId: string): Agent | undefined =>
  activeProfile(data).agents.find((a) => a.id === agentId);

/** One agent's sessions, newest activity first; the session list reads this
 * and every conversation write lands in its own folder. */
export const readSessions = (agentId: string): SessionMeta[] =>
  [...sessions.values()]
    .filter((session) => session.agentId === agentId)
    .sort(
      (a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt),
    );

export const readSessionMeta = (id: string): SessionMeta | undefined =>
  sessions.get(id);

/** A session folder lives under its agent; an unmaterialized id belongs to
 * the active agent, which is where its first run would put it. */
const agentFor = (id: string): string =>
  sessions.get(id)?.agentId ?? activeProfile(readUserData()).activeAgentId;

export const writeSessionMeta = async (meta: SessionMeta): Promise<void> => {
  const previous = sessions.get(meta.id);
  sessions.set(meta.id, meta);
  try {
    await invoke("save_session_file", {
      agent: meta.agentId,
      session: meta.id,
      name: META_FILE,
      contents: JSON.stringify(meta),
    });
    setSaveFailed(false);
  } catch (e) {
    console.error("save session.json failed", e);
    setSaveFailed(true);
  }
  // updatedAt alone changes on every flush; only structure is worth waking
  // the other windows for.
  const structural =
    !previous ||
    previous.title !== meta.title ||
    previous.externalId !== meta.externalId ||
    previous.model?.value !== meta.model?.value ||
    previous.model?.effort !== meta.model?.effort ||
    JSON.stringify(previous.custom ?? null) !==
      JSON.stringify(meta.custom ?? null) ||
    (previous.formats ?? []).join("|") !== (meta.formats ?? []).join("|");
  if (structural) notifySessionMetaChanged();
  emit();
};

/** Remember the model a run used; a session that has not materialized yet
 * does so here, exactly when its first run starts. */
export const rememberSessionModel = async (
  id: string,
  model: ModelSelection,
  agentId?: string,
): Promise<void> => {
  const meta = sessions.get(id);
  await writeSessionMeta(
    meta
      ? { ...meta, model }
      : {
          id,
          agentId: agentId ?? activeProfile(readUserData()).activeAgentId,
          title: "",
          createdAt: Date.now(),
          model,
        },
  );
};

export const readSessionMessages = async (
  id: string,
): Promise<SessionRepository | null> => {
  const cached = messageCache.get(id);
  if (cached) return cached;
  const raw = await invoke<string | null>("load_session_file", {
    agent: agentFor(id),
    session: id,
    name: MESSAGES_FILE,
  });
  if (!raw) return null;
  const repository = replayMessageLog(raw);
  messageCache.set(id, repository);
  persistedMessages.set(id, repository);
  // Compact a log bloated by superseded streaming updates: rewrite the
  // settled state once, as plain append lines plus the head marker.
  const lineCount = raw.split("\n").filter((line) => line.trim()).length;
  if (lineCount > repository.messages.length * 3 + 20) {
    const contents =
      repository.messages
        .map((item) => JSON.stringify({ op: "append", item }))
        .join("\n") +
      (repository.headId !== undefined
        ? `\n${JSON.stringify({ op: "head", id: repository.headId ?? null })}`
        : "") +
      "\n";
    // Awaited so a later append cannot land before the compaction rename.
    await invoke("save_session_file", {
      agent: agentFor(id),
      session: id,
      name: MESSAGES_FILE,
      contents,
    }).catch((e) => {
      console.error("compact messages.jsonl failed", e);
      setSaveFailed(true);
    });
  }
  return repository;
};

/** Events the disk is missing; `settled` marks new messages or branch
 * switches, which flush immediately instead of coalescing. */
const diffLog = (
  previous: SessionRepository,
  next: SessionRepository,
): { lines: string[]; settled: boolean } => {
  const before = new Map(
    previous.messages.map((item) => [item.message.id, item]),
  );
  const lines: string[] = [];
  let settled = false;
  let lastAppend: string | undefined;
  for (const item of next.messages) {
    const stored = withoutAttachmentFiles(item);
    const old = before.get(stored.message.id);
    if (!old) {
      lines.push(JSON.stringify({ op: "append", item: stored }));
      settled = true;
      lastAppend = stored.message.id as string;
    } else if (
      JSON.stringify(withoutAttachmentFiles(old)) !== JSON.stringify(stored)
    )
      lines.push(JSON.stringify({ op: "update", item: stored }));
  }
  const after = new Set(next.messages.map((item) => String(item.message.id)));
  for (const item of previous.messages) {
    if (after.has(String(item.message.id))) continue;
    lines.push(JSON.stringify({ op: "delete", id: item.message.id }));
    settled = true;
  }
  // An append already carries the head; only branch switches need a marker.
  if (
    (next.headId ?? null) !== (previous.headId ?? null) &&
    next.headId !== lastAppend
  ) {
    lines.push(JSON.stringify({ op: "head", id: next.headId ?? null }));
    settled = true;
  }
  return { lines, settled };
};

const clearFlushTimer = (id: string) => {
  const timer = flushTimers.get(id);
  if (timer) clearTimeout(timer);
  flushTimers.delete(id);
};

/** One flush at a time per session, in arrival order. */
const queueFlush = (id: string): Promise<void> => {
  const prev = flushChains.get(id) ?? Promise.resolve();
  const next = prev.then(() => flush(id));
  flushChains.set(
    id,
    next.catch(() => {}),
  );
  return next;
};

const scheduleFlush = (id: string) => {
  if (flushTimers.has(id)) return;
  flushTimers.set(
    id,
    setTimeout(() => {
      flushTimers.delete(id);
      void queueFlush(id);
    }, UPDATE_FLUSH_MS),
  );
};

const flush = async (id: string): Promise<void> => {
  const repository = messageCache.get(id);
  if (!repository) return;
  const previous = persistedMessages.get(id) ?? { messages: [] };
  const { lines } = diffLog(previous, repository);
  if (!lines.length) return;
  try {
    await invoke("append_session_file", {
      agent: agentFor(id),
      session: id,
      name: MESSAGES_FILE,
      contents: `${lines.join("\n")}\n`,
    });
    setSaveFailed(false);
  } catch (e) {
    // Keep the disk baseline truthful: the next flush retries the missing
    // events against what actually landed.
    console.error("append messages.jsonl failed", e);
    setSaveFailed(true);
    return;
  }
  persistedMessages.set(id, repository);
  notifySessionMessagesChanged(id);
  const meta = sessions.get(id);
  if (meta) await writeSessionMeta({ ...meta, updatedAt: Date.now() });
  else emit();
};

/** Diff against what landed on disk and append only the missing events.
 * Settled messages flush now; streaming growth coalesces briefly. */
export const writeSessionMessages = async (
  id: string,
  repository: SessionRepository,
): Promise<void> => {
  // Baseline is what landed on disk, never the latest in-memory state, so
  // a failed flush is retried in full on the next write.
  let previous = persistedMessages.get(id);
  if (!previous) {
    const raw = await invoke<string | null>("load_session_file", {
      agent: agentFor(id),
      session: id,
      name: MESSAGES_FILE,
    });
    previous = raw ? replayMessageLog(raw) : { messages: [] };
    persistedMessages.set(id, previous);
  }
  messageCache.set(id, repository);
  const { lines, settled } = diffLog(previous, repository);
  if (!lines.length) return;
  if (settled) {
    clearFlushTimer(id);
    await queueFlush(id);
  } else {
    scheduleFlush(id);
  }
};

export const removeSessionMessages = async (id: string): Promise<void> => {
  clearFlushTimer(id);
  messageCache.delete(id);
  persistedMessages.delete(id);
  flushChains.delete(id);
  try {
    await invoke("remove_session_file", {
      agent: agentFor(id),
      session: id,
      name: MESSAGES_FILE,
    });
    setSaveFailed(false);
  } catch (e) {
    console.error("remove messages.jsonl failed", e);
    setSaveFailed(true);
  }
};

export const readSessionFormatted = async (
  id: string,
): Promise<Record<string, unknown> | null> => {
  const raw = await invoke<string | null>("load_session_file", {
    agent: agentFor(id),
    session: id,
    name: FORMATTED_FILE,
  });
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
};

export const writeSessionFormatted = async (
  id: string,
  value: Record<string, unknown>,
): Promise<void> => {
  try {
    await invoke("save_session_file", {
      agent: agentFor(id),
      session: id,
      name: FORMATTED_FILE,
      contents: JSON.stringify(value),
    });
    setSaveFailed(false);
  } catch (e) {
    console.error("save formatted.json failed", e);
    setSaveFailed(true);
  }
};

/** Bytes a delete would take with it; confirmations state the loss. */
export const sessionsSize = (agentId: string, ids: string[]) =>
  invoke<number>("sessions_size", { agent: agentId, sessions: ids });

/** Delete a whole session folder; the index forgets it immediately. */
export const removeSession = async (id: string): Promise<void> => {
  const agentId = agentFor(id);
  clearFlushTimer(id);
  sessions.delete(id);
  messageCache.delete(id);
  persistedMessages.delete(id);
  flushChains.delete(id);
  try {
    await invoke("remove_session", { agent: agentId, session: id });
    setSaveFailed(false);
  } catch (e) {
    console.error("remove session failed", e);
    setSaveFailed(true);
  }
  notifySessionMetaChanged();
  emit();
};

export const readActiveSessionId = (agentId: string): string | undefined =>
  findAgent(readUserData(), agentId)?.activeSessionId;

export const writeActiveSessionId = (
  agentId: string,
  sessionId: string | undefined,
) => {
  const data = readUserData();
  if (!findAgent(data, agentId)) return;
  writeUserData(
    updateActiveProfile(data, (p) => ({
      ...p,
      agents: p.agents.map((a) => {
        if (a.id !== agentId) return a;
        const next = { ...a };
        if (sessionId) next.activeSessionId = sessionId;
        else delete next.activeSessionId;
        return next;
      }),
    })),
  );
};
