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
import {
  DEFAULT_AGENT_CONNECTORS,
  DEFAULT_AGENT_TOOLS,
  DEFAULT_PREFS,
  DEMO_PROVIDER,
  DEV_BUILD,
  seed,
} from "./defaults";
import { DEFAULT_PERSONA } from "./prompt-template";
import { normalizeAgentAvatar } from "./agent-avatar";
import i18n from "./i18n";
import { errorMessage } from "./error-message";
import {
  gmailAccountRefFor,
  mailAccountRefFor,
  removeProviderKey,
} from "./provider-keys";
import { getActivity } from "./session-activity";
import { hasActiveCommandRun } from "./command-runs";
import {
  detachFollowersOf,
  isValidFollowTarget,
  prefsForYaml,
  resolveProfilePrefs,
  storedPrefsForWrite,
} from "./profile-appearance";
import { mergeUserDataThreeWay } from "./user-data-merge";
import { notifySessionMetaChanged, notifyUserDataChanged } from "./window-sync";
import {
  isValid,
  normalize,
  type Agent,
  type ModelSelection,
  type Prefs,
  type Profile,
  type ProfileTrashEntry,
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
  setLocalProfileId,
  currentLocalProfileId,
  updateActiveProfile,
} from "./user-data-state";
import {
  agentFingerprint,
  agentFolders,
  collectAgentStoreChanges,
  forgetAgentFolderDocs,
  hydrateAgents,
  rekeyAgentDocs,
  resetAgentDocs,
} from "./agent-docs";
import {
  agentFor,
  ensureSessionIndex,
  forgetSessionProfile,
  loadSessionIndex,
  profileForSession,
  readProfileSessions,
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
  GmailAccount,
  MailAccount,
  ModelSelection,
  Prefs,
  Profile,
  ProfileTrashEntry,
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
  currentLocalProfileId,
  readUserData,
  setLocalProfileId,
  subscribeUserData,
  userDataLoadFailed,
  userDataSaveFailed,
} from "./user-data-state";
export {
  ensureSessionIndex,
  profileForSession,
  readProfileSessions,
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
  copyProviderKey,
  getProviderKey,
  githubConnectRef,
  githubConnectRefFor,
  gmailAccountRefFor,
  gmailConnectRef,
  gmailConnectRefFor,
  hasProviderKey,
  mailAccountRefFor,
  mailConnectRef,
  mailConnectRefFor,
  providerKeyHint,
  providerKeyRef,
  providerKeyRefFor,
  removeGithubConnectToken,
  removeMailConnectPassword,
  removeProviderKey,
  searchKeyRef,
  searchKeyRefFor,
  setGithubConnectToken,
  setMailConnectPassword,
  setProviderKey,
  ttsKeyRef,
  ttsKeyRefFor,
} from "./provider-keys";

/** The YAML keeps live profiles (and Trash entries), the default profile id
 * and agent id lists; agent content and sessions live in per-profile folders. */
const profileYamlDoc = (profile: Profile) => {
  const { agents, ...rest } = profile;
  return {
    ...rest,
    prefs: prefsForYaml(profile.prefs),
    agents: agents.map((a) => a.id),
  };
};

const documentOf = (data: UserData) => ({
  profiles: data.profiles.map(profileYamlDoc),
  activeProfileId: data.activeProfileId,
  ...(data.profileTrash?.length
    ? {
        profileTrash: data.profileTrash.map((entry) => ({
          profile: profileYamlDoc(entry.profile),
          deletedAt: entry.deletedAt,
          ...(entry.sessionCount !== undefined
            ? { sessionCount: entry.sessionCount }
            : {}),
        })),
      }
    : {}),
});

/** Last YAML string believed to be on disk (read or committed) and the data
 * snapshot that produced it; used as native `save_user_store` CAS expected
 * value and three-way merge base across webviews. */
let persistedYaml: string | null = null;
let persistedData: UserData | null = null;

const parseHydrateDisk = async (
  raw: string | null,
): Promise<UserData | null> => {
  if (raw === null) return null;
  let parsed: RawUserData | null = null;
  try {
    parsed = parse(raw) as RawUserData;
  } catch {
    return null;
  }
  if (!isValid(parsed)) return null;
  await migrateInlineSessions(parsed);
  await migrateSessionFolders(parsed);
  resetAgentDocs();
  const hydrated = await hydrateAgents(parsed);
  return normalize(hydrated.data);
};

export const applyAndPersist = async (data: UserData): Promise<boolean> => {
  setCache(normalize(data));
  setLoadFailed(false);
  emit();
  return persist();
};

/** Serialize writes per webview and coordinate across webviews with native
 * write-set CAS. Each attempt writes the full agent-file diff and YAML in one
 * Rust-locked operation; on CAS conflict we read fresh disk state, merge
 * three ways (base, local, disk) and retry under the new expected string. */
let saving: Promise<unknown> = Promise.resolve();
const persistNow = async (): Promise<boolean> => {
  for (let attempt = 0; attempt < 8; attempt++) {
    const local = readUserData();
    const contents = stringify(documentOf(local));
    const changes = collectAgentStoreChanges(local);
    if (
      contents === persistedYaml &&
      changes.files.length === 0 &&
      changes.removeAgents.length === 0
    ) {
      setSaveFailed(false);
      return true;
    }
    const committed =
      (await invoke<boolean>("save_user_store", {
        expectedYaml: persistedYaml,
        contents,
        files: changes.files,
        removeAgents: changes.removeAgents,
      })) === true;
    if (committed) {
      changes.commit();
      persistedYaml = contents;
      persistedData = local;
      setSaveFailed(false);
      notifyUserDataChanged();
      return true;
    }

    // Another webview committed between our baseline and write: merge onto
    // what is actually on disk instead of clobbering its changes.
    const raw = await invoke<string | null>("load_user_data");
    resetAgentDocs();
    const disk = await parseHydrateDisk(raw);
    if (!disk) {
      setLoadFailed(true);
      setSaveFailed(true);
      emit();
      return false;
    }
    const base = persistedData ?? disk;
    const merged = mergeUserDataThreeWay(base, local, disk);
    setCache(merged);
    emit();
    persistedYaml = raw;
    persistedData = disk;
  }
  setSaveFailed(true);
  emit();
  return false;
};

const persist = (): Promise<boolean> => {
  const task = saving
    .then(() => persistNow())
    .catch((e) => {
      console.error("save_user_store failed", e);
      setSaveFailed(true);
      return false;
    });
  saving = task.then(() => undefined);
  return task;
};

/** Move embedded and flat sessions out of the raw document before hydration
 * or any persist can rewrite the YAML and drop them. Only once every file
 * migration has succeeded do we hydrate agents, update the cache, load the
 * session index when needed, and rewrite a single-file layout into folders. */
const migrateLegacyFoldersIntoProfiles = async (
  profiles: { id: string; agents: { id: string }[] }[],
): Promise<void> => {
  const pairs: [string, string][] = [];
  for (const profile of profiles)
    for (const agent of profile.agents) pairs.push([profile.id, agent.id]);
  await invoke("migrate_profile_folders", { pairs });
};

const loadAndMigrateUserData = async (
  parsed: RawUserData,
  raw: string,
  withSessions: boolean,
): Promise<void> => {
  const inlineMigrated = await migrateInlineSessions(parsed);
  const flatMigrated = await migrateSessionFolders(parsed);
  await migrateLegacyFoldersIntoProfiles(
    parsed.profiles.map((p) => ({
      id: p.id,
      agents: p.agents.map((a) => ({
        id: typeof a === "string" ? a : a.id,
      })),
    })),
  );
  resetAgentDocs();
  const hydrated = await hydrateAgents(parsed);
  const next = normalize(hydrated.data);
  setCache(next);
  setLoadFailed(false);
  persistedData = next;
  persistedYaml = raw;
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
  persistedYaml = null;
  persistedData = null;
  const raw = await invoke<string | null>("load_user_data");
  if (raw === null) {
    const seeded = normalize(seed());
    setCache(seeded);
    setLocalProfileId(null);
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
    await loadAndMigrateUserData(parsed, raw, withSessions);
  } else {
    // Leave a broken file untouched so the user can fix it; run on seeds
    // until an explicit in-app change writes a valid document over it.
    setLoadFailed(true);
    setCache(seed());
    setLocalProfileId(null);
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

const pruneSessionsNotInDocument = (data: UserData): void => {
  for (const [id, meta] of [...sessions.entries()]) {
    const ownerPid = profileForSession(id);
    const ownerProfile = data.profiles.find((p) => p.id === ownerPid);
    if (
      !ownerProfile ||
      !ownerProfile.agents.some((a) => a.id === meta.agentId)
    ) {
      sessions.delete(id);
      forgetSessionLog(id);
      forgetSessionProfile(id);
    }
  }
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
  pruneSessionsNotInDocument(next);
  void persist();
  emit();
};

/** Re-read the file and folders after the user edits them externally. */
export const reloadUserData = async (): Promise<void> => {
  const raw = await invoke<string | null>("load_user_data");
  if (raw === null) {
    setLoadFailed(true);
    emit();
    throw new Error("user-data.yaml is missing");
  }
  let parsed: RawUserData | null = null;
  try {
    parsed = parse(raw) as RawUserData;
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
  await loadAndMigrateUserData(parsed, raw, true);
  emit();
};

/** Re-read the YAML after the other window wrote it. This keeps session
 * message caches and in-flight flushes intact: the chat window may be
 * streaming while Settings saves. It joins the write queue so a local
 * write is never overwritten by a read that started before it. */
export const syncUserDataFromDisk = (force = false): Promise<void> => {
  const task = saving
    .then(async () => {
      const raw = await invoke<string | null>("load_user_data");
      // Agent edits (name, avatar, tools) write agent.yaml files without
      // changing the id-only root YAML; cross-window pushes pass force so
      // unchanged YAML never skips re-hydrating the agent folders.
      if (raw === null || (!force && raw === persistedYaml)) return;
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
      resetAgentDocs();
      const hydrated = await hydrateAgents(parsed);
      const next = normalize(hydrated.data);
      setCache(next);
      setLoadFailed(false);
      persistedData = next;
      persistedYaml = raw;
      pruneSessionsNotInDocument(next);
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
  const { profileTrash: _trash, ...data } = readUserData();
  const profiles = await Promise.all(
    data.profiles.map(async (profile) => ({
      ...profile,
      agents: await Promise.all(
        profile.agents.map(async (agent) => ({
          ...agent,
          sessions: await Promise.all(
            readProfileSessions(profile.id, agent.id).map(async (meta) => ({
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

let prefsMemo: { chain: Profile[]; value: Prefs } | undefined;

/** Effective prefs of this webview's active Profile (resolving appearance
 * follow). Memoized on the follow-chain Profile object references so repeated
 * `useSyncExternalStore` snapshots are referentially stable. */
export const readPrefs = (): Prefs => {
  const data = readUserData();
  const profile = activeProfile(data);
  const chain: Profile[] = [profile];
  const seen = new Set<string>([profile.id]);
  let cursor = profile.prefs.appearanceSourceId;
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const next = data.profiles.find((p) => p.id === cursor);
    if (!next) break;
    chain.push(next);
    cursor = next.prefs.appearanceSourceId;
  }
  if (
    prefsMemo &&
    prefsMemo.chain.length === chain.length &&
    prefsMemo.chain.every((item, index) => item === chain[index])
  )
    return prefsMemo.value;
  const value = resolveProfilePrefs(profile, data.profiles);
  prefsMemo = { chain, value };
  return value;
};

export const writePrefs = (prefs: Prefs) => {
  const data = readUserData();
  writeUserData(
    updateActiveProfile(data, (p) => ({
      ...p,
      prefs: storedPrefsForWrite(p, prefs, data.profiles),
    })),
  );
};

/** Set or clear one Profile's appearance follow link. Returns false when the
 * link would point at a missing Profile or form a cycle. */
export const setAppearanceFollow = (
  profileId: string,
  sourceId: string | null,
): boolean => {
  const data = readUserData();
  const target = data.profiles.find((p) => p.id === profileId);
  if (!target) return false;
  if (sourceId === null) {
    const resolved = resolveProfilePrefs(target, data.profiles);
    const prefs: Prefs = {
      ...target.prefs,
      theme: resolved.theme,
      fonts: resolved.fonts,
      language: resolved.language,
      shortcuts: resolved.shortcuts,
    };
    delete prefs.appearanceSourceId;
    writeUserData({
      ...data,
      profiles: data.profiles.map((p) =>
        p.id === profileId ? { ...p, prefs } : p,
      ),
    });
    return true;
  }
  if (!isValidFollowTarget(data.profiles, profileId, sourceId)) return false;
  const prefs = storedPrefsForWrite(
    target,
    { ...target.prefs, appearanceSourceId: sourceId },
    data.profiles,
  );
  writeUserData({
    ...data,
    profiles: data.profiles.map((p) =>
      p.id === profileId ? { ...p, prefs } : p,
    ),
  });
  return true;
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
  const profileId = activeProfile(readUserData()).id;
  try {
    await invoke("remove_agent", { agent: id, profile: profileId });
    forgetAgentFolderDocs(profileId, id);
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
  await invoke("rename_agent", {
    from: oldId,
    to: newId,
    profile: profile.id,
  });
  rekeyAgentDocs(oldId, newId, profile.id);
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
  const profileId = profileForSession(id);
  const previous = sessions.get(id);
  forgetSessionLog(id);
  sessions.delete(id);
  try {
    await invoke("remove_session", {
      agent: agentId,
      session: id,
      profile: profileId,
    });
  } catch (e) {
    console.error("remove session failed", e);
    setSaveFailed(true);
    if (previous && !sessions.has(id)) sessions.set(id, previous);
    emit();
    throw e;
  }
  forgetSessionProfile(id);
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

/** Pure list of API key refs owned by `profile` that no other live Profile
 * references. Used only when the person explicitly checks "also delete API
 * keys" (or permanently empties Trash), so shared/custom refs are never
 * deleted while another Profile still points at them. */
export const profileKeysToDelete = (
  profile: Profile,
  otherProfiles: Profile[],
): string[] => {
  const own = new Set<string>();
  const p = profile.id;
  for (const provider of profile.providers) {
    own.add(`provider-${p}-${provider.id}`);
    if (provider.keyRef && provider.keyRef.startsWith(`provider-${p}-`))
      own.add(provider.keyRef);
  }
  for (const source of profile.prefs.search.sources) {
    own.add(`search-${p}-${source.id}`);
    if (source.keyRef && source.keyRef.startsWith(`search-${p}-`))
      own.add(source.keyRef);
  }
  own.add(`connect-${p}-github`);
  own.add(`connect-${p}-mail`);
  own.add(`connect-${p}-gmail`);
  for (const account of profile.prefs.connect.mail.accounts) {
    own.add(mailAccountRefFor(p, account.id));
    if (account.keyRef?.startsWith(`connect-${p}-mail`))
      own.add(account.keyRef);
  }
  for (const account of profile.prefs.connect.gmail.accounts) {
    own.add(gmailAccountRefFor(p, account.id));
    if (account.keyRef?.startsWith(`connect-${p}-gmail`))
      own.add(account.keyRef);
  }
  own.add(`tts-${p}`);
  if (
    profile.prefs.services.tts.keyRef &&
    profile.prefs.services.tts.keyRef === `tts-${p}`
  )
    own.add(profile.prefs.services.tts.keyRef);

  const stillUsed = new Set<string>();
  for (const other of otherProfiles) {
    for (const provider of other.providers)
      if (provider.keyRef) stillUsed.add(provider.keyRef);
    for (const source of other.prefs.search.sources)
      if (source.keyRef) stillUsed.add(source.keyRef);
    for (const provider of other.providers)
      stillUsed.add(`provider-${other.id}-${provider.id}`);
    for (const source of other.prefs.search.sources)
      stillUsed.add(`search-${other.id}-${source.id}`);
    stillUsed.add(`connect-${other.id}-github`);
    stillUsed.add(`connect-${other.id}-mail`);
    stillUsed.add(`connect-${other.id}-gmail`);
    for (const account of other.prefs.connect.mail.accounts) {
      stillUsed.add(mailAccountRefFor(other.id, account.id));
      if (account.keyRef) stillUsed.add(account.keyRef);
    }
    for (const account of other.prefs.connect.gmail.accounts) {
      stillUsed.add(gmailAccountRefFor(other.id, account.id));
      if (account.keyRef) stillUsed.add(account.keyRef);
    }
    stillUsed.add(`tts-${other.id}`);
  }
  return [...own].filter((ref) => !stillUsed.has(ref));
};

const uniqueAgentIdFor = (profiles: Profile[], base: string): string => {
  const taken = new Set(profiles.flatMap((p) => p.agents.map((a) => a.id)));
  if (!taken.has(base)) return base;
  for (let attempt = 0; attempt < 100; attempt++) {
    const candidate = `${base}-${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`;
    if (!taken.has(candidate)) return candidate;
  }
  throw new Error("could not allocate a unique agent id");
};

/** Await queued store writes in this webview and flush any remaining diff. */
const flushUserDataWrites = async (): Promise<boolean> => {
  await saving;
  return persist();
};

const validateAgentMove = (
  data: UserData,
  fromProfileId: string,
  toProfileId: string,
  agentId: string,
): Agent => {
  if (fromProfileId === toProfileId)
    throw new Error(i18n.t("agent.moveSameProfile"));
  const source = data.profiles.find((p) => p.id === fromProfileId);
  const target = data.profiles.find((p) => p.id === toProfileId);
  if (!source || !target) throw new Error(i18n.t("profile.notFound"));
  const agent = source.agents.find((a) => a.id === agentId);
  if (!agent) throw new Error(i18n.t("agent.notFound"));
  if (source.agents.length <= 1)
    throw new Error(i18n.t("agent.moveLastBlocked"));
  if (target.agents.some((a) => a.id === agentId))
    throw new Error(i18n.t("agent.moveTargetExists"));
  for (const meta of readProfileSessions(fromProfileId, agentId)) {
    const activity = getActivity(meta.id);
    if (activity.running || activity.waiting || hasActiveCommandRun(meta.id))
      throw new Error(i18n.t("agent.moveBusy"));
  }
  return agent;
};

/** Move an agent and its whole folder (sessions, transcripts, workspaces) to
 * another live Profile, keeping its agent id. Native `move_agent_to_profile`
 * checks YAML CAS before touching the folder and holds STORE + SESSION locks;
 * on CAS conflict we sync disk and retry with fresh state. */
export const moveAgentToProfile = async (
  fromProfileId: string,
  toProfileId: string,
  agentId: string,
): Promise<void> => {
  await ensureSessionIndex();
  if (!(await flushUserDataWrites()))
    throw new Error(i18n.t("agent.moveSaveFailed"));
  try {
    await flushSessionLogs();
  } catch (cause) {
    throw new Error(
      i18n.t("agent.moveFailed", { reason: errorMessage(cause) }),
    );
  }

  for (let attempt = 0; attempt < 6; attempt++) {
    const data = readUserData();
    const agent = validateAgentMove(data, fromProfileId, toProfileId, agentId);
    const next: UserData = {
      ...data,
      profiles: data.profiles.map((p) => {
        if (p.id === fromProfileId) {
          const agents = p.agents.filter((a) => a.id !== agentId);
          return {
            ...p,
            agents,
            activeAgentId:
              p.activeAgentId === agentId ? agents[0].id : p.activeAgentId,
          };
        }
        if (p.id === toProfileId) return { ...p, agents: [...p.agents, agent] };
        return p;
      }),
    };

    let committed = false;
    try {
      committed = await invoke<boolean>("move_agent_to_profile", {
        fromProfile: fromProfileId,
        toProfile: toProfileId,
        agent: agentId,
        expectedYaml: persistedYaml,
        contents: stringify(documentOf(next)),
      });
    } catch (cause) {
      await syncUserDataFromDisk().catch(() => {});
      throw new Error(
        i18n.t("agent.moveFailed", { reason: errorMessage(cause) }),
      );
    }
    if (committed) {
      await reloadUserData();
      notifySessionMetaChanged();
      notifyUserDataChanged();
      return;
    }
    await syncUserDataFromDisk();
  }
  throw new Error(i18n.t("agent.moveConflict"));
};

/** Copy only an agent's configuration into `targetProfileId` (the same
 * Profile or another one) under a fresh globally unique id. Never copies
 * sessions, workspaces or `activeSessionId`; the five agent files and the
 * YAML write commit together through `save_user_store`. */
export const copyAgentToProfile = async (
  sourceProfileId: string,
  sourceAgentId: string,
  targetProfileId: string,
): Promise<Agent> => {
  const data = readUserData();
  const sourceProfile = data.profiles.find((p) => p.id === sourceProfileId);
  const targetProfile = data.profiles.find((p) => p.id === targetProfileId);
  const source = sourceProfile?.agents.find((a) => a.id === sourceAgentId);
  if (!sourceProfile || !targetProfile || !source)
    throw new Error(i18n.t("agent.notFound"));

  const cleanBase =
    source.id.replace(/[^A-Za-z0-9._-]/g, "-").replace(/^[^A-Za-z0-9]+/, "") ||
    "agent";
  const id = uniqueAgentIdFor(data.profiles, `${cleanBase.slice(0, 110)}-copy`);
  const copied: Agent = structuredClone(source);
  copied.id = id;
  copied.name =
    sourceProfileId === targetProfileId
      ? i18n.t("agent.copyName", { name: source.name })
      : source.name;
  delete copied.activeSessionId;

  const ok = await applyAndPersist({
    ...data,
    profiles: data.profiles.map((p) =>
      p.id === targetProfileId ? { ...p, agents: [...p.agents, copied] } : p,
    ),
  });
  if (!ok) {
    await reloadUserData().catch(() => {});
    throw new Error(i18n.t("agent.copyFailed"));
  }
  return (
    readUserData()
      .profiles.find((p) => p.id === targetProfileId)
      ?.agents.find((a) => a.id === id) ?? copied
  );
};

export const listProfiles = (): Profile[] => readUserData().profiles;

const EMPTY_PROFILE_TRASH: ProfileTrashEntry[] = [];

export const readProfileTrash = (): ProfileTrashEntry[] =>
  readUserData().profileTrash ?? EMPTY_PROFILE_TRASH;

/** Create an independent Profile with fresh clean defaults: new Kat (unique
 * agent id, default persona), empty providers, safe tool defaults and fresh
 * prefs. Never copies another Profile's providers or keyRefs. */
export const createProfile = async (rawName: string): Promise<Profile> => {
  const name = rawName.trim();
  if (!name) throw new Error("Profile name is required");
  const data = readUserData();
  const id = `p-${crypto.randomUUID()}`;
  const katId = uniqueAgentIdFor(data.profiles, "kat");
  const kat: Agent = {
    id: katId,
    name: "Kat",
    systemPrompt: DEFAULT_PERSONA,
    tools: { ...DEFAULT_AGENT_TOOLS },
    connectors: { ...DEFAULT_AGENT_CONNECTORS },
  };
  const prefs = structuredClone(DEFAULT_PREFS);
  const profile: Profile = {
    id,
    name,
    prefs,
    agents: [kat],
    activeAgentId: katId,
    providers: [],
  };
  const ok = await applyAndPersist({
    ...data,
    profiles: [...data.profiles, profile],
  });
  if (!ok) throw new Error("could not save new Profile");
  await loadSessionIndex();
  return readUserData().profiles.find((p) => p.id === id) ?? profile;
};

export const renameProfile = async (
  profileId: string,
  rawName: string,
): Promise<void> => {
  const name = rawName.trim();
  if (!name) throw new Error("Profile name is required");
  const data = readUserData();
  if (!data.profiles.some((p) => p.id === profileId))
    throw new Error("Profile not found");
  const ok = await applyAndPersist({
    ...data,
    profiles: data.profiles.map((p) =>
      p.id === profileId ? { ...p, name } : p,
    ),
  });
  if (!ok) throw new Error("could not save Profile rename");
};

/** Set or clear a Profile's avatar (`normalizeAgentAvatar` values: twemoji,
 *  http(s) or data:image/png|svg). Omitting/invalid avatar removes the key. */
export const setProfileAvatar = async (
  profileId: string,
  avatar: string | undefined,
): Promise<void> => {
  const nextAvatar = avatar ? normalizeAgentAvatar(avatar) : undefined;
  const data = readUserData();
  if (!data.profiles.some((p) => p.id === profileId))
    throw new Error("Profile not found");
  const ok = await applyAndPersist({
    ...data,
    profiles: data.profiles.map((p) => {
      if (p.id !== profileId) return p;
      const next = { ...p };
      if (nextAvatar) next.avatar = nextAvatar;
      else delete next.avatar;
      return next;
    }),
  });
  if (!ok) throw new Error("could not save Profile avatar");
};

const dropProfileSessionsFromMemory = (profile: Profile): void => {
  for (const agent of profile.agents)
    forgetAgentFolderDocs(profile.id, agent.id);
  const agentIds = new Set(profile.agents.map((a) => a.id));
  for (const [id, meta] of [...sessions.entries()]) {
    if (agentIds.has(meta.agentId) && profileForSession(id) === profile.id) {
      sessions.delete(id);
      forgetSessionLog(id);
      forgetSessionProfile(id);
    }
  }
};

/** Delete a Profile. With `deleteKeys: true`, all of its unshared API keys
 * must be deleted first; any key failure leaves the Profile and its folder
 * untouched. Without `deleteKeys` (default), the Profile folder moves into
 * Trash with keyRefs intact and the entry is recoverable via Restore. */
export const deleteProfile = async (
  profileId: string,
  options: { deleteKeys: boolean },
): Promise<void> => {
  await ensureSessionIndex();
  const data = readUserData();
  const profile = data.profiles.find((p) => p.id === profileId);
  if (!profile) throw new Error("Profile not found");
  if (data.profiles.length <= 1)
    throw new Error("Cannot delete the last Profile");

  const sessionCount = profile.agents.reduce(
    (sum, agent) => sum + readProfileSessions(profileId, agent.id).length,
    0,
  );

  if (options.deleteKeys) {
    const keys = profileKeysToDelete(
      profile,
      data.profiles.filter((p) => p.id !== profileId),
    );
    // Strict ordering: every key removal must succeed before Profile data moves.
    for (const ref of keys) await removeProviderKey(ref);

    const remaining = detachFollowersOf(data.profiles, profileId).filter(
      (p) => p.id !== profileId,
    );
    const nextDefault = remaining.some((p) => p.id === data.activeProfileId)
      ? data.activeProfileId
      : remaining[0].id;
    const localDeleted = activeProfile(data).id === profileId;
    const prevLocal = currentLocalProfileId();
    if (localDeleted) setLocalProfileId(nextDefault);
    const ok = await applyAndPersist({
      ...data,
      profiles: remaining,
      activeProfileId: nextDefault,
    });
    if (!ok) {
      setLocalProfileId(prevLocal);
      await syncUserDataFromDisk();
      throw new Error("could not save Profile deletion");
    }
    await invoke("remove_profile_folder", {
      profile: profileId,
      trash: false,
    });
    dropProfileSessionsFromMemory(profile);
    notifySessionMetaChanged();
    emit();
    return;
  }

  // Recoverable Trash: move folder first (rollback on CAS failure), keys stay.
  await invoke("move_profile_folder", { profile: profileId, to_trash: true });
  const detached = detachFollowersOf(data.profiles, profileId);
  const trashedPrefs = { ...profile.prefs };
  if (trashedPrefs.appearanceSourceId) {
    const trashedResolved = resolveProfilePrefs(profile, data.profiles);
    trashedPrefs.theme = trashedResolved.theme;
    trashedPrefs.fonts = trashedResolved.fonts;
    trashedPrefs.language = trashedResolved.language;
    trashedPrefs.shortcuts = trashedResolved.shortcuts;
    delete trashedPrefs.appearanceSourceId;
  }
  const remaining = detached.filter((p) => p.id !== profileId);
  const nextDefault = remaining.some((p) => p.id === data.activeProfileId)
    ? data.activeProfileId
    : remaining[0].id;
  const localDeleted = activeProfile(data).id === profileId;
  const prevLocal = currentLocalProfileId();
  const entry: ProfileTrashEntry = {
    profile: { ...profile, prefs: trashedPrefs },
    deletedAt: Date.now(),
    sessionCount,
  };
  if (localDeleted) setLocalProfileId(nextDefault);
  for (const agent of profile.agents)
    forgetAgentFolderDocs(profile.id, agent.id);
  const ok = await applyAndPersist({
    ...data,
    profiles: remaining,
    activeProfileId: nextDefault,
    profileTrash: [...(data.profileTrash ?? []), entry],
  });
  if (!ok) {
    setLocalProfileId(prevLocal);
    await invoke("move_profile_folder", {
      profile: profileId,
      to_trash: false,
    }).catch(() => {});
    await reloadUserData().catch(() => {});
    throw new Error("could not move Profile into Trash");
  }
  dropProfileSessionsFromMemory(profile);
  notifySessionMetaChanged();
  emit();
};

export const restoreProfileFromTrash = async (
  profileId: string,
): Promise<void> => {
  const data = readUserData();
  const entry = data.profileTrash?.find(
    (item) => item.profile.id === profileId,
  );
  if (!entry) throw new Error("Profile is not in Trash");
  // Restore folder first so disk location is ready before YAML points at it.
  await invoke("move_profile_folder", {
    profile: profileId,
    to_trash: false,
  });
  // Hydrate agents from the restored folder (and seed their disk baselines)
  // BEFORE persisting YAML so stub Trash agent entries never overwrite the
  // restored persona, tools or reminder files.
  const hydrated = await hydrateAgents({
    activeProfileId: profileId,
    profiles: [
      {
        ...entry.profile,
        agents: entry.profile.agents.map((a) => a.id),
      },
    ],
  } as unknown as RawUserData);
  const restoredProfile = hydrated.data.profiles[0] ?? entry.profile;
  const remainingTrash = (data.profileTrash ?? []).filter(
    (item) => item.profile.id !== profileId,
  );
  const ok = await applyAndPersist({
    ...data,
    profiles: [...data.profiles, restoredProfile],
    profileTrash: remainingTrash,
  });
  if (!ok) {
    await invoke("move_profile_folder", {
      profile: profileId,
      to_trash: true,
    }).catch(() => {});
    resetAgentDocs();
    await reloadUserData().catch(() => {});
    throw new Error("could not restore Profile from Trash");
  }
  await reloadUserData();
  notifySessionMetaChanged();
};

/** Permanently remove a Trash entry and clean its remaining keys. Key removal
 * runs first; failure leaves the Trash entry and folder untouched. */
export const deleteTrashedProfileForever = async (
  profileId: string,
): Promise<void> => {
  const data = readUserData();
  const entry = data.profileTrash?.find(
    (item) => item.profile.id === profileId,
  );
  if (!entry) throw new Error("Profile is not in Trash");
  const otherTrashAsProfiles = (data.profileTrash ?? [])
    .filter((item) => item.profile.id !== profileId)
    .map((item) => item.profile);
  const keys = profileKeysToDelete(entry.profile, [
    ...data.profiles,
    ...otherTrashAsProfiles,
  ]);
  for (const ref of keys) await removeProviderKey(ref);

  await invoke("remove_profile_folder", { profile: profileId, trash: true });
  const next = readUserData();
  const ok = await applyAndPersist({
    ...next,
    profileTrash: (next.profileTrash ?? []).filter(
      (item) => item.profile.id !== profileId,
    ),
  });
  if (!ok) throw new Error("could not remove Profile from Trash");
};

/** This webview's active Profile id (respects window/Settings local binding,
 * falling back to a live Profile if the stored one disappeared). */
export const currentProfileId = (): string => activeProfile(readUserData()).id;

/** Bind only this webview's active Profile and notify local subscribers.
 * Never touches stored `activeProfileId` or other windows' Profile choice. */
export const switchLocalProfile = (profileId: string): boolean => {
  const data = readUserData();
  if (!data.profiles.some((p) => p.id === profileId)) return false;
  if (
    activeProfile(data).id === profileId &&
    currentLocalProfileId() === profileId
  )
    return true;
  setLocalProfileId(profileId);
  emit();
  return true;
};

/** Store the default Profile used by a cold-start main window, without moving
 * any open window's local Profile binding. */
export const setDefaultProfileId = async (
  profileId: string,
): Promise<boolean> => {
  const data = readUserData();
  if (!data.profiles.some((p) => p.id === profileId)) return false;
  if (data.activeProfileId === profileId) return true;
  return applyAndPersist({ ...data, activeProfileId: profileId });
};
