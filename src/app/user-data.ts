/** The user's own document, hierarchical: user profiles contain agents,
 * agents contain sessions; settings live on the profile and credentials will
 * join it when they land. The document is one user-editable YAML file; the
 * Rust side (src-tauri) only moves bytes, this module parses, validates and
 * caches it. Software seeds live in defaults.ts. The app body keeps no user
 * state of its own; every read and write goes through this module. */

import { invoke } from "@tauri-apps/api/core";
import { parse, stringify } from "yaml";
import type { Locale } from "./i18n";
import { DEFAULT_PREFS, seed } from "./defaults";

export type Prefs = {
  /** Open the chat with the thread list hidden. */
  sidebarCollapsed: boolean;
  /** Theme override; "system" follows the OS. */
  theme: "system" | "light" | "dark";
  /** UI locale; only English ships today. */
  language: Locale;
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

/** A conversation: thread metadata plus its stored message tree. */
export type Session = {
  id: string;
  title: string;
  createdAt: number;
  status?: "regular" | "archived";
  externalId?: string;
  custom?: Record<string, unknown>;
  formats?: string[];
  messages?: SessionRepository;
  formatted?: Record<string, unknown>;
};

export type Agent = {
  id: string;
  name: string;
  sessions: Session[];
  /** Reopened on launch; cleared when the user starts a fresh thread. */
  activeSessionId?: string;
};

export type Profile = {
  id: string;
  name: string;
  prefs: Prefs;
  agents: Agent[];
  activeAgentId: string;
};

export type UserData = {
  profiles: Profile[];
  activeProfileId: string;
};

/** In-memory copy, loaded before the first render; writes flow through it. */
let cache: UserData = seed();

/** True when the file exists but could not be read; the UI surfaces it. */
let loadFailed = false;
export const userDataLoadFailed = () => loadFailed;

/** Serialize writes so a burst of setting changes cannot race on disk. */
let saving: Promise<unknown> = Promise.resolve();
const persist = () => {
  const contents = stringify(cache);
  saving = saving
    .then(() => invoke("save_user_data", { contents }))
    .catch((e) => console.error("save_user_data failed", e));
};

const isValid = (data: UserData | null): data is UserData =>
  !!data &&
  Array.isArray(data.profiles) &&
  data.profiles.length > 0 &&
  data.profiles.every(
    (p) => !!p && !!p.id && !!p.name && Array.isArray(p.agents),
  );

/** Stored trees predate newer pref keys; fill defaults on every read. */
const normalize = (data: UserData): UserData => {
  for (const profile of data.profiles) {
    profile.prefs = { ...DEFAULT_PREFS, ...profile.prefs };
    for (const agent of profile.agents) if (agent) agent.sessions ??= [];
  }
  return data;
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

/** One-time lift of the web version's localStorage keys into the file. */
const migrate = (): UserData | null => {
  try {
    const whole = JSON.parse(
      localStorage.getItem("katcpt:user") ?? "null",
    ) as UserData | null;
    if (isValid(whole)) {
      localStorage.removeItem("katcpt:user");
      return whole;
    }
    const prefs = JSON.parse(
      localStorage.getItem("katcpt:prefs") ?? "null",
    ) as Partial<Prefs> | null;
    const agents = JSON.parse(
      localStorage.getItem("katcpt:agents") ?? "null",
    ) as { catalog: Agent[]; selectedId: string } | null;
    if (!prefs && !agents) return null;
    const data = seed();
    const profile = data.profiles[0];
    if (prefs) profile.prefs = { ...profile.prefs, ...prefs };
    if (agents?.catalog?.length) {
      profile.agents = agents.catalog.map((a) => ({ ...a, sessions: [] }));
      profile.activeAgentId = agents.selectedId;
    }
    localStorage.removeItem("katcpt:prefs");
    localStorage.removeItem("katcpt:agents");
    return data;
  } catch {
    return null;
  }
};

/** Load the YAML file once at startup; seed (or migrate) on first run. */
export const initUserData = async (): Promise<void> => {
  const raw = await invoke<string | null>("load_user_data");
  if (raw === null) {
    cache = normalize(migrate() ?? seed());
    persist();
    return;
  }
  let parsed: UserData | null = null;
  try {
    parsed = parse(raw) as UserData;
  } catch {
    // Hand-edited into invalid YAML; fall through to the seed below.
  }
  if (isValid(parsed)) {
    cache = normalize(parsed);
    return;
  }
  // Leave a broken file untouched so the user can fix it; run on seeds until
  // an explicit in-app change writes a valid document over it.
  loadFailed = true;
  cache = seed();
};

export const readUserData = (): UserData => cache;

export const writeUserData = (data: UserData) => {
  const next = normalize(data);
  // Skip no-op writes (e.g. the mount-time prefs echo) so a broken file is
  // not clobbered before the user actually changes something.
  if (stringify(next) === stringify(cache)) return;
  cache = next;
  loadFailed = false;
  persist();
  emit();
};

/** Re-read the file after the user edits it externally; throws if invalid. */
export const reloadUserData = async (): Promise<void> => {
  const raw = await invoke<string | null>("load_user_data");
  const parsed = raw ? (parse(raw) as UserData) : null;
  if (!isValid(parsed)) throw new Error("not a valid KatCPT data file");
  cache = normalize(parsed);
  loadFailed = false;
  emit();
};

export const userDataPath = () => invoke<string>("user_data_path");

export const revealUserData = () => invoke<void>("reveal_user_data");

/** YAML copy for the export save dialog; the live file stays the source. */
export const exportUserData = (): string => stringify(cache);

const activeProfile = (data: UserData): Profile =>
  data.profiles.find((p) => p.id === data.activeProfileId) ?? data.profiles[0];

export const readPrefs = (): Prefs => activeProfile(readUserData()).prefs;

export const writePrefs = (prefs: Prefs) => {
  const data = readUserData();
  activeProfile(data).prefs = prefs;
  writeUserData(data);
};

/** Picker-facing view of the active profile's agents. */
export type AgentState = { catalog: Agent[]; selectedId: string };

export const readAgents = (): AgentState => {
  const profile = activeProfile(readUserData());
  return { catalog: profile.agents, selectedId: profile.activeAgentId };
};

export const writeAgents = (state: AgentState) => {
  const data = readUserData();
  const profile = activeProfile(data);
  profile.agents = state.catalog;
  profile.activeAgentId = state.selectedId;
  writeUserData(data);
};

const findAgent = (data: UserData, agentId: string): Agent | undefined =>
  activeProfile(data).agents.find((a) => a.id === agentId);

/** Sessions of one agent; the thread-list storage reads and writes through
 * these so every conversation lands in the user's YAML document. */
export const readSessions = (agentId: string): Session[] =>
  findAgent(readUserData(), agentId)?.sessions ?? [];

export const writeSessions = (agentId: string, sessions: Session[]) => {
  const data = readUserData();
  const agent = findAgent(data, agentId);
  if (!agent) return;
  agent.sessions = sessions;
  writeUserData(data);
};

export const readActiveSessionId = (agentId: string): string | undefined =>
  findAgent(readUserData(), agentId)?.activeSessionId;

export const writeActiveSessionId = (
  agentId: string,
  sessionId: string | undefined,
) => {
  const data = readUserData();
  const agent = findAgent(data, agentId);
  if (!agent) return;
  if (sessionId) agent.activeSessionId = sessionId;
  else delete agent.activeSessionId;
  writeUserData(data);
};
