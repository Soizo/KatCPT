/** The store's shapes and read-time repairs: pure types, validation and
 * normalization, so every load path fills defaults the same way. */

import { LOCALES, type Locale } from "./i18n";
import {
  isDefaultDelimiters,
  isValidDelimiters,
  tryConvertLegacyDelimiters,
  type PromptDelimiters,
} from "./prompt-template";
import { normalizeShortcuts, type Shortcuts } from "./shortcuts";
import {
  normalizeAgentTools as cleanAgentTools,
  type AgentTools,
} from "./tool-registry";
import { DEFAULT_AGENT_CONNECTORS, DEFAULT_PREFS, DEV_BUILD } from "./defaults";
import { sanitizeAppearanceLinks } from "./profile-appearance";

/** Web search and page-reading sources. Exa works keyless out of the box;
 * the others need a key in the OS keychain. Custom sources point at the
 * user's own SearXNG instance, HTTP search API or MCP search server. */
export const SEARCH_PROVIDERS = [
  "exa",
  "firecrawl",
  "tavily",
  "searxng",
  "http",
  "mcp",
] as const;
export type SearchProviderId = (typeof SEARCH_PROVIDERS)[number];

/** One configured source instance. The sources array order is the fallback
 * chain: a failed search or page read tries the next enabled source. Several
 * instances of one kind are allowed (two SearXNG boxes, two keys of a vendor);
 * each keeps its own keychain reference. */
export type SearchSource = {
  id: string;
  kind: SearchProviderId;
  enabled: boolean;
  /** Display name; unset shows the kind's product name. */
  name?: string;
  keyRef?: string;
  /** SearXNG base, custom HTTP endpoint or MCP server URL. */
  url?: string;
  /** Custom HTTP JSON mapping onto a source row. */
  fields?: {
    resultsPath?: string;
    titleField?: string;
    urlField?: string;
    contentField?: string;
  };
  /** Custom MCP search tool name. */
  tool?: string;
};

export type SearchPrefs = {
  sources: SearchSource[];
};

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
    /** Read-aloud through an OpenAI-compatible /audio/speech endpoint the user
     * connects (local or online). The key lives in the OS keychain. */
    tts: {
      enabled: boolean;
      /** Base URL of the speech API; `/audio/speech` is appended. */
      baseUrl: string;
      keyRef?: string;
      model: string;
      voice: string;
      /** Audio format requested; wav works for OpenAI and Groq Orpheus alike. */
      format: string;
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
    /** Mail through himalaya; non-secret server fields only, password in secrets. */
    mail: {
      enabled: boolean;
      backend: "imap" | "jmap";
      server: string;
      username: string;
    };
    /** Gmail through gwscli with OAuth read-only tokens in the secrets store. */
    gmail: {
      enabled: boolean;
    };
  };
  /** Web search and page-reading source; keys live in the OS keychain. */
  search: SearchPrefs;
  /** Follow another Profile's appearance by reference (theme, fonts,
   * language, shortcuts). When set, those four fields are resolved from the
   * source Profile and omitted from this Profile's stored YAML. */
  appearanceSourceId?: string;
  /** CSS font-family stacks per slot; var() and local fonts allowed. */
  fonts: {
    sans: string;
    mono: string;
    serif: string;
    latex: string;
    /** Emoji rendering: the bundled Twemoji Clean font or the platform font. */
    emoji: "twemoji" | "system";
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
  /** One-shot runs: the model sees only the current user turn. */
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
  mail: boolean;
  gmail: boolean;
};

export type Agent = {
  id: string;
  name: string;
  /** Markdown persona, sent as the system message on every run. */
  systemPrompt?: string;
  /** Free-form text appended to the persona verbatim; Reset never touches it.
   * The run sends `systemPrompt + systemPromptExtra` as one system message. */
  systemPromptExtra?: string;
  /** Reminder block repeated on the newest user turn. Unset or empty sends
   * no reminder; nothing falls back to a default block. */
  reminder?: string;
  /** Archived legacy variable script: never executed, kept for reference. */
  variables?: string;
  /** Literal placeholder symbols shared by persona and reminder. */
  delimiters?: PromptDelimiters;
  /** Inert archive of a legacy regex pattern that could not be represented
   * as literal delimiters. Never compiled or executed. */
  legacyPattern?: string;
  /** What new sessions of this agent start on. Unset means "last used": a new
   * session reopens on `lastModel` rather than a fixed default. */
  defaultModel?: ModelSelection;
  /** The model this agent last ran; the fallback for a new session when no
   * default is set. Written by the run, never hand-edited in the picker. */
  lastModel?: ModelSelection;
  /** Which web tools this agent may use. */
  tools?: AgentTools;
  /** Which connected CLIs this agent may use. */
  connectors?: AgentConnectors;
  /** Reopened on launch; cleared when the user starts a fresh session. */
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

export type ProfileTrashEntry = {
  profile: Profile;
  deletedAt: number;
  /** Sessions inside the trashed folder at delete time, for Trash listing. */
  sessionCount?: number;
};

export type UserData = {
  profiles: Profile[];
  activeProfileId: string;
  /** Recoverably trashed Profiles retaining keyRefs and folder placement. */
  profileTrash?: ProfileTrashEntry[];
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
type RawInlineSession = Partial<SessionMeta> & {
  id: string;
  messages?: SessionRepository;
  formatted?: Record<string, unknown>;
};
type RawAgent = Partial<Agent> & {
  id: string;
  name?: unknown;
  sessions?: RawInlineSession[];
  template?: unknown;
};
type RawProfile = Omit<Profile, "agents"> & { agents: (string | RawAgent)[] };
export type RawUserData = {
  profiles: RawProfile[];
  activeProfileId: string;
  profileTrash?: {
    profile: RawProfile;
    deletedAt: number;
    sessionCount?: number;
  }[];
};

const isSafeProfileId = (value: string): boolean =>
  value.length > 0 &&
  value.length <= 128 &&
  value !== "." &&
  value !== ".." &&
  /^[A-Za-z0-9_.-]+$/.test(value);

const isValidRawProfile = (p: RawProfile): boolean =>
  !!p &&
  typeof p.id === "string" &&
  isSafeProfileId(p.id) &&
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
      new Set(p.providers.map((x) => x.id)).size === p.providers.length));

/** Structural gate: anything malformed is a broken file, left untouched.
 * Semantic repairs (unknown pref values, dangling ids) happen in normalize. */
export const isValid = (data: RawUserData | null): data is RawUserData =>
  !!data &&
  typeof data.activeProfileId === "string" &&
  Array.isArray(data.profiles) &&
  data.profiles.length > 0 &&
  data.profiles.every(isValidRawProfile) &&
  (data.profileTrash === undefined ||
    (Array.isArray(data.profileTrash) &&
      data.profileTrash.every(
        (entry) =>
          !!entry &&
          typeof entry.deletedAt === "number" &&
          Number.isFinite(entry.deletedAt) &&
          isValidRawProfile(entry.profile),
      )));

/** Stored trees predate newer slots and may carry hand-edited values; fill
 * defaults and repair dangling references on every read. Pure: never mutate
 * the input, so writeUserData can diff it against cache. */
export const cleanSelection = (value: unknown): ModelSelection | undefined => {
  const s = value as ModelSelection | undefined;
  if (!s || typeof s.value !== "string" || !s.value) return undefined;
  return typeof s.effort === "string"
    ? { value: s.value, effort: s.effort }
    : { value: s.value };
};

/** A missing connector block means the agent predates it, so it starts on. */
export const normalizeAgentConnectors = (value: unknown): AgentConnectors => {
  const connectors = (value ?? {}) as Partial<AgentConnectors>;
  return {
    github:
      typeof connectors.github === "boolean"
        ? connectors.github
        : DEFAULT_AGENT_CONNECTORS.github,
    mail:
      typeof connectors.mail === "boolean"
        ? connectors.mail
        : DEFAULT_AGENT_CONNECTORS.mail,
    gmail:
      typeof connectors.gmail === "boolean"
        ? connectors.gmail
        : DEFAULT_AGENT_CONNECTORS.gmail,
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
  const rawTts = (services.tts ?? {}) as Partial<Prefs["services"]["tts"]>;
  const seedTts = DEFAULT_PREFS.services.tts;
  const tts: Prefs["services"]["tts"] = {
    enabled:
      typeof rawTts.enabled === "boolean" ? rawTts.enabled : seedTts.enabled,
    baseUrl:
      typeof rawTts.baseUrl === "string" ? rawTts.baseUrl : seedTts.baseUrl,
    model: typeof rawTts.model === "string" ? rawTts.model : seedTts.model,
    voice: typeof rawTts.voice === "string" ? rawTts.voice : seedTts.voice,
    format:
      typeof rawTts.format === "string" && rawTts.format
        ? rawTts.format
        : seedTts.format,
  };
  if (typeof rawTts.keyRef === "string" && rawTts.keyRef)
    tts.keyRef = rawTts.keyRef;
  return { namer, tts };
};

/** Canonical placeholder fields for an agent: a valid `delimiters` wins,
 * otherwise a convertible legacy `template.pattern` becomes literal symbols
 * and an unconvertible one survives only as `legacyPattern`. Default symbols
 * are stored as unset. */
export const normalizeAgentPlaceholders = (input: {
  delimiters?: unknown;
  legacyPattern?: unknown;
  template?: unknown;
}): Pick<Agent, "delimiters" | "legacyPattern"> => {
  let legacyPattern =
    typeof input.legacyPattern === "string" && input.legacyPattern
      ? input.legacyPattern
      : undefined;
  let delimiters: PromptDelimiters | undefined;
  if (isValidDelimiters(input.delimiters)) {
    delimiters = {
      open: input.delimiters.open,
      close: input.delimiters.close,
    };
  } else {
    const pattern =
      input.template &&
      typeof input.template === "object" &&
      typeof (input.template as { pattern?: unknown }).pattern === "string"
        ? (input.template as { pattern: string }).pattern
        : undefined;
    if (pattern !== undefined) {
      const converted = tryConvertLegacyDelimiters(pattern);
      if (converted) delimiters = converted;
      else legacyPattern ??= pattern;
    }
  }
  const result: Pick<Agent, "delimiters" | "legacyPattern"> = {};
  if (delimiters && !isDefaultDelimiters(delimiters))
    result.delimiters = delimiters;
  if (legacyPattern) result.legacyPattern = legacyPattern;
  return result;
};

/** A hand-edited connector flag falls back to off; the keychain remains the
 * source of truth for whether a token exists. */
const normalizeConnect = (value: unknown): Prefs["connect"] => {
  const connect = (value ?? {}) as Partial<Prefs["connect"]>;
  const github = (connect.github ?? {}) as Partial<Prefs["connect"]["github"]>;
  const mail = (connect.mail ?? {}) as Partial<Prefs["connect"]["mail"]>;
  const gmail = (connect.gmail ?? {}) as Partial<Prefs["connect"]["gmail"]>;
  return {
    github: {
      enabled:
        typeof github.enabled === "boolean"
          ? github.enabled
          : DEFAULT_PREFS.connect.github.enabled,
    },
    mail: {
      enabled:
        typeof mail.enabled === "boolean"
          ? mail.enabled
          : DEFAULT_PREFS.connect.mail.enabled,
      backend: mail.backend === "jmap" ? "jmap" : "imap",
      server:
        typeof mail.server === "string"
          ? mail.server
          : DEFAULT_PREFS.connect.mail.server,
      username:
        typeof mail.username === "string"
          ? mail.username
          : DEFAULT_PREFS.connect.mail.username,
    },
    gmail: {
      enabled:
        typeof gmail.enabled === "boolean"
          ? gmail.enabled
          : DEFAULT_PREFS.connect.gmail.enabled,
    },
  };
};

/** Kinds whose credential is an API key; Exa's is optional (keyless default). */
const KEYED_SEARCH: readonly SearchProviderId[] = [
  "exa",
  "firecrawl",
  "tavily",
  "http",
];

const cleanSearchSource = (value: unknown): SearchSource | null => {
  const raw = (value ?? {}) as Partial<SearchSource>;
  if (typeof raw.id !== "string" || !raw.id) return null;
  if (!SEARCH_PROVIDERS.includes(raw.kind as SearchProviderId)) return null;
  const next: SearchSource = {
    id: raw.id,
    kind: raw.kind as SearchProviderId,
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : true,
  };
  if (typeof raw.name === "string" && raw.name) next.name = raw.name;
  if (typeof raw.keyRef === "string" && raw.keyRef) next.keyRef = raw.keyRef;
  if (typeof raw.url === "string" && raw.url) next.url = raw.url;
  const fields = raw.fields;
  if (fields && typeof fields === "object") {
    const clean: NonNullable<SearchSource["fields"]> = {};
    for (const key of [
      "resultsPath",
      "titleField",
      "urlField",
      "contentField",
    ] as const)
      if (typeof fields[key] === "string") clean[key] = fields[key];
    if (Object.keys(clean).length) next.fields = clean;
  }
  if (typeof raw.tool === "string" && raw.tool) next.tool = raw.tool;
  return next;
};

/** A hand-edited sources array is the user's own (even empty). The old
 * single-source shape migrates to a one-entry chain that keeps its stored
 * keychain reference, so no key is ever re-entered. */
const normalizeSearch = (
  value: unknown,
  profileId: string,
): Prefs["search"] => {
  const search = (value ?? {}) as Record<string, unknown>;
  if (Array.isArray(search.sources)) {
    const seen = new Set<string>();
    const sources: SearchSource[] = [];
    for (const entry of search.sources) {
      const clean = cleanSearchSource(entry);
      if (!clean || seen.has(clean.id)) continue;
      seen.add(clean.id);
      sources.push(clean);
    }
    return { sources };
  }
  const kind = SEARCH_PROVIDERS.includes(search.provider as SearchProviderId)
    ? (search.provider as SearchProviderId)
    : "exa";
  const source: SearchSource = { id: kind, kind, enabled: true };
  if (KEYED_SEARCH.includes(kind))
    source.keyRef = `search-${profileId}-${kind}`;
  if (
    kind === "searxng" &&
    typeof search.searxngUrl === "string" &&
    search.searxngUrl
  )
    source.url = search.searxngUrl;
  const http = search.http as
    | {
        url?: unknown;
        resultsPath?: unknown;
        titleField?: unknown;
        urlField?: unknown;
        contentField?: unknown;
      }
    | undefined;
  if (kind === "http" && http && typeof http.url === "string" && http.url) {
    source.url = http.url;
    const fields: NonNullable<SearchSource["fields"]> = {};
    if (typeof http.resultsPath === "string")
      fields.resultsPath = http.resultsPath;
    if (typeof http.titleField === "string")
      fields.titleField = http.titleField;
    if (typeof http.urlField === "string") fields.urlField = http.urlField;
    if (typeof http.contentField === "string")
      fields.contentField = http.contentField;
    if (Object.keys(fields).length) source.fields = fields;
  }
  const mcp = search.mcp as { url?: unknown; tool?: unknown } | undefined;
  if (kind === "mcp" && mcp && typeof mcp.url === "string" && mcp.url) {
    source.url = mcp.url;
    if (typeof mcp.tool === "string" && mcp.tool) source.tool = mcp.tool;
  }
  return { sources: [source] };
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

const normalizePrefsForProfile = (
  profileId: string,
  rawPrefs: Prefs,
): Prefs => {
  const prefs: Prefs = { ...DEFAULT_PREFS, ...rawPrefs };
  if (!THEMES.includes(prefs.theme)) prefs.theme = DEFAULT_PREFS.theme;
  if (!LOCALES.some((l) => l.id === prefs.language))
    prefs.language = DEFAULT_PREFS.language;
  if (typeof prefs.sidebarCollapsed !== "boolean")
    prefs.sidebarCollapsed = DEFAULT_PREFS.sidebarCollapsed;
  if (typeof prefs.autoCompact !== "boolean")
    prefs.autoCompact = DEFAULT_PREFS.autoCompact;
  prefs.devMode =
    typeof prefs.devMode === "boolean" ? prefs.devMode : DEV_BUILD;
  prefs.shortcuts = normalizeShortcuts(prefs.shortcuts);
  prefs.services = normalizeServices(prefs.services);
  prefs.connect = normalizeConnect(prefs.connect);
  prefs.search = normalizeSearch(prefs.search, profileId);
  const fonts = { ...DEFAULT_PREFS.fonts, ...prefs.fonts };
  for (const key of ["sans", "mono", "serif", "latex"] as const)
    if (typeof fonts[key] !== "string") fonts[key] = DEFAULT_PREFS.fonts[key];
  const legacy = fonts.emoji as unknown;
  const legacyMode =
    typeof legacy === "object" && legacy !== null
      ? (legacy as { mode?: unknown }).mode
      : legacy;
  fonts.emoji = legacyMode === "system" ? "system" : DEFAULT_PREFS.fonts.emoji;
  prefs.fonts = fonts;
  if (typeof prefs.appearanceSourceId !== "string")
    delete prefs.appearanceSourceId;
  return prefs;
};

const normalizeAgentEntry = (a: Agent): Agent => {
  const next = { ...a };
  if (typeof next.systemPrompt !== "string") delete next.systemPrompt;
  if (typeof next.systemPromptExtra !== "string") delete next.systemPromptExtra;
  if (typeof next.reminder !== "string") delete next.reminder;
  if (typeof next.variables !== "string") delete next.variables;
  const placeholders = normalizeAgentPlaceholders({
    delimiters: next.delimiters,
    legacyPattern: next.legacyPattern,
    template: (next as { template?: unknown }).template,
  });
  delete (next as Record<string, unknown>).template;
  delete next.delimiters;
  delete next.legacyPattern;
  Object.assign(next, placeholders);
  const defaultModel = cleanSelection(next.defaultModel);
  if (defaultModel) next.defaultModel = defaultModel;
  else delete next.defaultModel;
  const lastModel = cleanSelection(next.lastModel);
  if (lastModel) next.lastModel = lastModel;
  else delete next.lastModel;
  next.tools = cleanAgentTools(next.tools);
  next.connectors = normalizeAgentConnectors(next.connectors);
  return next;
};

export const normalize = (data: UserData): UserData => {
  const liveIds = new Set(data.profiles.map((p) => p.id));
  const rawProfiles = data.profiles.map((profile) => {
    const prefs = normalizePrefsForProfile(profile.id, profile.prefs);
    const activeAgentId = profile.agents.some(
      (a) => a.id === profile.activeAgentId,
    )
      ? profile.activeAgentId
      : profile.agents[0].id;
    const agents = profile.agents.map(normalizeAgentEntry);
    return {
      ...profile,
      prefs,
      agents,
      activeAgentId,
      providers: normalizeProviders(profile.providers),
    };
  });
  const profiles = sanitizeAppearanceLinks(rawProfiles);
  const activeProfileId = profiles.some((p) => p.id === data.activeProfileId)
    ? data.activeProfileId
    : profiles[0].id;

  const next: UserData = { ...data, profiles, activeProfileId };
  const seenTrash = new Set<string>();
  const trash: NonNullable<UserData["profileTrash"]> = [];
  for (const entry of data.profileTrash ?? []) {
    if (
      !entry ||
      !entry.profile ||
      liveIds.has(entry.profile.id) ||
      seenTrash.has(entry.profile.id) ||
      typeof entry.deletedAt !== "number"
    )
      continue;
    seenTrash.add(entry.profile.id);
    const raw = entry.profile;
    const agentIds: Agent[] = raw.agents.map((a) =>
      typeof a === "string" ? { id: a, name: a } : normalizeAgentEntry(a),
    );
    const profile: Profile = {
      ...raw,
      prefs: normalizePrefsForProfile(raw.id, raw.prefs),
      agents: agentIds,
      activeAgentId: agentIds.some((a) => a.id === raw.activeAgentId)
        ? raw.activeAgentId
        : (agentIds[0]?.id ?? ""),
      providers: normalizeProviders(raw.providers),
    };
    trash.push({
      profile,
      deletedAt: entry.deletedAt,
      ...(typeof entry.sessionCount === "number"
        ? { sessionCount: entry.sessionCount }
        : {}),
    });
  }
  if (trash.length) next.profileTrash = trash;
  else delete next.profileTrash;
  return next;
};
