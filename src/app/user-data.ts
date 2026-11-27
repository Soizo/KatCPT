/** The user's own document, hierarchical: user profiles contain agents,
 * agents contain sessions; settings live on the profile and credentials will
 * join it when they land. Software seeds live in defaults.ts, not here. The
 * app body (registry components and the shell) keeps no user state of its
 * own; every read and write goes through this module, under one key so user
 * data can be exported or cleared whole. The only other reader is the
 * pre-paint theme script in index.html, which must run before modules load. */

import type { Locale } from "./i18n";
import { DEFAULT_PREFS, seed } from "./defaults";

const PREFIX = "katcpt:";
const KEY = "user";

const load = <T>(key: string): T | null => {
  try {
    return JSON.parse(localStorage.getItem(PREFIX + key) ?? "null") as T | null;
  } catch {
    return null;
  }
};

const save = (key: string, value: unknown) => {
  localStorage.setItem(PREFIX + key, JSON.stringify(value));
};

export type Prefs = {
  /** Open the chat with the thread list hidden. */
  sidebarCollapsed: boolean;
  /** Theme override; "system" follows the OS. */
  theme: "system" | "light" | "dark";
  /** UI locale; only English ships today. */
  language: Locale;
};

/** A conversation; messages join when thread persistence lands. */
export type Session = {
  id: string;
  title: string;
  createdAt: number;
};

export type Agent = {
  id: string;
  name: string;
  sessions: Session[];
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

/** One-time lift of the flat pre-hierarchy keys into the profile tree. */
const migrate = (): UserData | null => {
  const prefs = load<Partial<Prefs>>("prefs");
  const agents = load<{ catalog: Agent[]; selectedId: string }>("agents");
  if (!prefs && !agents) return null;
  const data = seed();
  const profile = data.profiles[0];
  if (prefs) profile.prefs = { ...profile.prefs, ...prefs };
  if (agents?.catalog?.length) {
    profile.agents = agents.catalog.map((a) => ({ ...a, sessions: [] }));
    profile.activeAgentId = agents.selectedId;
  }
  localStorage.removeItem(PREFIX + "prefs");
  localStorage.removeItem(PREFIX + "agents");
  save(KEY, data);
  return data;
};

/** Stored trees predate newer pref keys; fill defaults on every read. */
const normalize = (data: UserData): UserData => {
  for (const profile of data.profiles)
    profile.prefs = { ...DEFAULT_PREFS, ...profile.prefs };
  return data;
};

export const readUserData = (): UserData =>
  normalize(load<UserData>(KEY) ?? migrate() ?? seed());

export const writeUserData = (data: UserData) => save(KEY, data);

/** The whole user document as JSON, for backup or moving between browsers. */
export const exportUserData = (): string =>
  JSON.stringify(readUserData(), null, 2);

/** Replace the user document from an exported file; throws on invalid input. */
export const importUserData = (json: string) => {
  const data = JSON.parse(json) as UserData;
  const valid =
    Array.isArray(data?.profiles) &&
    data.profiles.length > 0 &&
    data.profiles.every((p) => p.id && p.name && Array.isArray(p.agents));
  if (!valid) throw new Error("not a KatCPT user-data file");
  writeUserData(normalize(data));
};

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
