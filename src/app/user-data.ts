/** The user's own store, hierarchical: user profiles contain agents, agents
 * own sessions, preferences and provider entries live on the profile; the
 * keys themselves stay in the OS keychain, the YAML holds references only.
 * Preferences are user-editable YAML (`user-data.yaml`); each agent owns a
 * folder (`agents/<id>/agent.yaml`, `system.txt`, `sessions/<id>/…`), so the
 * persona is a plain text file the user can edit and sessions sit under their
 * agent. The Rust side (src-tauri) only moves bytes; this module parses,
 * validates and caches it. Software seeds live in defaults.ts. The app body
 * keeps no user state of its own; every read and write goes through this
 * module. The pieces live beside it: schema, state, agent folders, session
 * index, transcript log, migrations and keychain wrappers; this file owns
 * the write queue and re-exports the whole public surface. */

import { invoke } from "@tauri-apps/api/core";
import { parse, stringify } from "yaml";
import { DEMO_PROVIDER, DEV_BUILD, seed } from "./defaults";
import { notifySessionMetaChanged, notifyUserDataChanged } from "./window-sync";
import {
  isValid,
  normalize,
  type Agent,
  type ModelSelection,
  type Prefs,
  type Profile,
  type Provider,
  type RawUserData,
  type SearchSource,
  type UserData,
} from "./user-data-schema";
import {
  activeProfile,
  emit,
  findAgent,
  readUserData,
  setCache,
  setLoadFailed,
  setSaveFailed,
  updateActiveProfile,
} from "./user-data-state";
import {
  agentFingerprint,
  agentFolders,
  hydrateAgents,
  rekeyAgentDocs,
  resetAgentDocs,
  syncAgentFolders,
} from "./agent-docs";
import {
  agentFor,
  ensureSessionIndex,
  loadSessionIndex,
  readSessionFormatted,
  readSessions,
  sessions,
  writeSessionMeta,
} from "./session-index";
import {
  flushSessionLogs,
  forgetSessionLog,
  readSessionMessages,
  resetSessionLogs,
} from "./session-log";
import {
  migrateInlineSessions,
  migrateSessionFolders,
} from "./user-data-migrations";

export type {
  Agent,
  AgentConnectors,
  AgentTools,
  ModelSelection,
  Prefs,
  Profile,
  Provider,
  ProviderFormat,
  ProviderModel,
  SessionMeta,
  SearchPrefs,
  SearchProviderId,
  SearchSource,
  SessionRepository,
  UserData,
} from "./user-data-schema";
export { PROVIDER_FORMATS, SEARCH_PROVIDERS } from "./user-data-schema";
export {
  readUserData,
  subscribeUserData,
  userDataLoadFailed,
  userDataSaveFailed,
} from "./user-data-state";
export {
  ensureSessionIndex,
  readSessionFormatted,
  readSessionMeta,
  readSessions,
  refreshSessionIndex,
  rememberSessionModel,
  revealSessionFolder,
  sessionsSize,
  writeSessionFormatted,
  writeSessionMeta,
} from "./session-index";
export {
  invalidateSessionLogCache,
  readSessionMessages,
  removeSessionMessages,
  stripLegacyCheckpointPrefix,
  writeSessionMessages,
} from "./session-log";
export {
  getProviderKey,
  githubConnectRef,
  hasProviderKey,
  providerKeyHint,
  providerKeyRef,
  removeGithubConnectToken,
  removeProviderKey,
  searchKeyRef,
  setGithubConnectToken,
  setProviderKey,
  ttsKeyRef,
} from "./provider-keys";

/** The YAML keeps the profiles and the agent order; agent content and
 * sessions live in their folders. */
const documentOf = (data: UserData) => ({
  profiles: data.profiles.map(({ agents, ...profile }) => ({
    ...profile,
    agents: agents.map((a) => a.id),
  })),
  activeProfileId: data.activeProfileId,
});

/** Serialize writes so a burst of setting changes cannot race on disk. Each
 * queued write serializes the cache when it runs, not when it is queued, so a
 * cross-window sync that lands first is part of what gets saved. */
let saving: Promise<unknown> = Promise.resolve();
const persist = (): Promise<void> => {
  saving = saving
    .then(() => syncAgentFolders(readUserData()))
    .then(() =>
      invoke("save_user_data", {
        contents: stringify(documentOf(readUserData())),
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
  return saving.then(() => undefined);
};

/** Move embedded and flat sessions out of the raw document before hydration
 * or any persist can rewrite the YAML and drop them. Only once every file
 * migration has succeeded do we hydrate agents, update the cache, load the
 * session index when needed, and rewrite a single-file layout into folders. */
const loadAndMigrateUserData = async (
  parsed: RawUserData,
  withSessions: boolean,
): Promise<void> => {
  const inlineMigrated = await migrateInlineSessions(parsed);
  const flatMigrated = await migrateSessionFolders(parsed);
  const hydrated = await hydrateAgents(parsed);
  setCache(normalize(hydrated.data));
  setLoadFailed(false);
  if (inlineMigrated || flatMigrated || withSessions) await loadSessionIndex();
  if (hydrated.rewrite) await persist();
};

/** Load the YAML file once at startup; seed (or migrate) on first run. The
 * preferences window skips the session index: it never lists sessions, and
 * the chat window has already migrated them. It loads on demand instead. */
export const initUserData = async ({
  sessions: withSessions = true,
}: { sessions?: boolean } = {}): Promise<void> => {
  resetSessionLogs();
  resetAgentDocs();
  const raw = await invoke<string | null>("load_user_data");
  if (raw === null) {
    setCache(normalize(seed()));
    void persist();
    if (withSessions) await loadSessionIndex();
    return;
  }
  let parsed: RawUserData | null = null;
  try {
    parsed = parse(raw) as RawUserData;
  } catch {
    // Hand-edited into invalid YAML; fall through to the seed below.
  }
  if (isValid(parsed)) {
    await loadAndMigrateUserData(parsed, withSessions);
  } else {
    // Leave a broken file untouched so the user can fix it; run on seeds
    // until an explicit in-app change writes a valid document over it.
    setLoadFailed(true);
    setCache(seed());
    if (withSessions) await loadSessionIndex();
  }
};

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
    stringify(documentOf(next)) === stringify(documentOf(readUserData())) &&
    !agentsChanged(next, readUserData())
  )
    return;
  setCache(next);
  setLoadFailed(false);
  // Agents that left the list take their session index entries with them.
  const known = new Set([...agentFolders(next).keys()]);
  for (const [id, meta] of sessions)
    if (!known.has(meta.agentId)) {
      sessions.delete(id);
      forgetSessionLog(id);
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
    setLoadFailed(true);
    emit();
    throw new Error("not a valid KatCPT data file");
  }
  resetAgentDocs();
  resetSessionLogs();
  await loadAndMigrateUserData(parsed, true);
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
        setLoadFailed(true);
        emit();
        return;
      }
      const hydrated = await hydrateAgents(parsed);
      setCache(normalize(hydrated.data));
      setLoadFailed(false);
      const known = new Set([...agentFolders(readUserData()).keys()]);
      for (const [id, meta] of sessions)
        if (!known.has(meta.agentId)) {
          sessions.delete(id);
          forgetSessionLog(id);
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
  await ensureSessionIndex();
  await flushSessionLogs();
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
              messages:
                (await readSessionMessages(meta.id, { compact: false })) ??
                undefined,
              formatted: (await readSessionFormatted(meta.id)) ?? undefined,
            })),
          ),
        })),
      ),
    })),
  );
  return stringify({ ...data, profiles });
};

export const readPrefs = (): Prefs => activeProfile(readUserData()).prefs;

export const writePrefs = (prefs: Prefs) => {
  writeUserData(updateActiveProfile(readUserData(), (p) => ({ ...p, prefs })));
};

/** The active profile's fallback chain, in try order. */
export const readSearchSources = (): SearchSource[] =>
  readPrefs().search.sources;

export const writeSearchSources = (sources: SearchSource[]) => {
  const current = readPrefs();
  writePrefs({ ...current, search: { sources } });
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

/** Remember the model an agent last ran, so a new session with no default
 * reopens on it. Writes only when the choice actually changes, so a run on the
 * same model never churns the document. */
export const rememberAgentModel = (
  agentId: string | undefined,
  model: ModelSelection,
): void => {
  if (!agentId) return;
  const state = readAgents();
  const agent = state.agents.find((a) => a.id === agentId);
  if (!agent) return;
  if (
    agent.lastModel?.value === model.value &&
    agent.lastModel?.effort === model.effort
  )
    return;
  writeAgents({
    ...state,
    agents: state.agents.map((a) =>
      a.id === agentId ? { ...a, lastModel: model } : a,
    ),
  });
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
  rekeyAgentDocs(oldId, newId);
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

/** The active profile's providers, plus the Demo while dev mode is on in a dev
 * build. Demo is ephemeral: it never enters the document and is never editable,
 * and release builds never surface it whatever Dev mode stores. The view stays
 * referentially stable because store subscribers use it as a snapshot. */
let providersView:
  | {
      profile: Profile;
      demo: boolean;
      value: Provider[];
    }
  | undefined;

export const readProviders = (): Provider[] => {
  const profile = activeProfile(readUserData());
  const demo = DEV_BUILD && profile.prefs.devMode;
  if (
    providersView &&
    providersView.profile === profile &&
    providersView.demo === demo
  )
    return providersView.value;
  const value = demo
    ? [DEMO_PROVIDER, ...profile.providers]
    : profile.providers;
  providersView = { profile, demo, value };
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

/** Delete a whole session folder; the index forgets it immediately and
 * restores its entry (rejecting) if native removal fails. */
export const removeSession = async (id: string): Promise<void> => {
  const agentId = agentFor(id);
  const previous = sessions.get(id);
  forgetSessionLog(id);
  sessions.delete(id);
  try {
    await invoke("remove_session", { agent: agentId, session: id });
  } catch (e) {
    console.error("remove session failed", e);
    setSaveFailed(true);
    if (previous && !sessions.has(id)) sessions.set(id, previous);
    emit();
    throw e;
  }
  setSaveFailed(false);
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
