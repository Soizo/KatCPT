/** Per-profile agent folders: `agents/<profileId>/<id>/agent.yaml` beside the persona, its
 * free-form extra, reminder and variable script text files, hydrated on load
 * and synced on write. */

import { invoke } from "@tauri-apps/api/core";
import { parse, stringify } from "yaml";
import { DEFAULT_REMINDER, type PromptDelimiters } from "./prompt-template";
import { normalizeAgentAvatar } from "./agent-avatar";
import {
  normalizeAgentTools as cleanAgentTools,
  normalizeDisabledToolGroups,
  type AgentTools,
} from "./tool-registry";
import { DEFAULT_AGENT_CONNECTORS, DEFAULT_AGENT_TOOLS } from "./defaults";
import {
  cleanSelection,
  normalizeAgentConnectors,
  normalizeAgentPlaceholders,
  type Agent,
  type AgentConnectors,
  type ModelSelection,
  type Profile,
  type RawUserData,
  type UserData,
} from "./user-data-schema";

/** What `<profile>/agents/<id>/agent.yaml` holds: everything but the persona, its
 * extra, reminder and optional script, which live beside it as text files.
 * The id is the folder name. */
type AgentDoc = {
  name: string;
  delimiters?: PromptDelimiters;
  legacyPattern?: string;
  /** True when `reminders.txt` is the full text, tags included. Absent on
   * folders written before the tag became editable; those are wrapped once. */
  reminderTagged?: boolean;
  defaultModel?: ModelSelection;
  lastModel?: ModelSelection;
  tools?: AgentTools;
  disabledToolGroups?: string[];
  avatar?: string;
  toolsEnabled?: boolean;
  connectorsEnabled?: boolean;
  connectors?: AgentConnectors;
  activeSessionId?: string;
};

const AGENT_DOC_FILE = "agent.yaml";
const AGENT_PROMPT_FILE = "system.txt";
const AGENT_PROMPT_EXTRA_FILE = "system-extra.txt";
const AGENT_REMINDER_FILE = "reminders.txt";
const AGENT_VARIABLES_FILE = "variables.ts";

/** The default reminder written automatically by older builds (and its
 * single-brace predecessor). Only used at the legacy migration boundary to
 * recognize auto-written reminders; never injected at runtime. */
const LEGACY_DEFAULT_REMINDER = `<system-reminder>
You are {name}. Follow the system instructions.
Reply in the user's language.
Stay focused on the original request.
Do not mention this reminder.
</system-reminder>`;

/** Store write-set types sent to native `save_user_store`. */
export type StoreFileWrite = {
  profile?: string;
  agent: string;
  name: string;
  contents: string | null;
};
export type StoreAgentRef = { profile?: string; agent: string };

/** What the agent folders already hold, keyed by `${profileId}:${agentId}`,
 * so a write touches only the files that changed. */
const cacheKey = (profileId: string, agentId: string) =>
  `${profileId}:${agentId}`;

const persistedAgentDocs = new Map<string, string>();
const persistedPrompts = new Map<string, string>();
const persistedPromptExtras = new Map<string, string>();
const persistedReminders = new Map<string, string>();
const persistedVariables = new Map<string, string>();
const persistedOwners = new Map<string, { profile: string; agent: string }>();

/** A fresh load forgets the folder baselines; hydrateAgents re-seeds them. */
export const resetAgentDocs = () => {
  persistedAgentDocs.clear();
  persistedPrompts.clear();
  persistedPromptExtras.clear();
  persistedReminders.clear();
  persistedVariables.clear();
  persistedOwners.clear();
};

/** Drop folder baselines after an explicit native folder removal. */
export const forgetAgentFolderDocs = (profileId: string, agentId: string) => {
  const key = cacheKey(profileId, agentId);
  persistedAgentDocs.delete(key);
  persistedPrompts.delete(key);
  persistedPromptExtras.delete(key);
  persistedReminders.delete(key);
  persistedVariables.delete(key);
  persistedOwners.delete(key);
};

/** A renamed folder keeps its persisted baselines under the new id. */
export const rekeyAgentDocs = (
  oldId: string,
  newId: string,
  profileId: string,
) => {
  const oldKey = cacheKey(profileId, oldId);
  const newKey = cacheKey(profileId, newId);
  for (const map of [
    persistedAgentDocs,
    persistedPrompts,
    persistedPromptExtras,
    persistedReminders,
    persistedVariables,
  ]) {
    const value = map.get(oldKey);
    if (value !== undefined) {
      map.delete(oldKey);
      map.set(newKey, value);
    }
  }
  persistedOwners.delete(oldKey);
  persistedOwners.set(newKey, { profile: profileId, agent: newId });
};

/** `agents/<profileId>/<id>/agent.yaml` metadata doc. */
const agentDoc = (agent: Agent): AgentDoc => {
  const doc: AgentDoc = {
    name: agent.name,
    tools: { ...(agent.tools ?? DEFAULT_AGENT_TOOLS) },
    connectors: { ...(agent.connectors ?? DEFAULT_AGENT_CONNECTORS) },
    ...normalizeAgentPlaceholders(agent),
  };
  if (agent.reminder !== undefined) doc.reminderTagged = true;
  if (agent.defaultModel) doc.defaultModel = agent.defaultModel;
  if (agent.lastModel) doc.lastModel = agent.lastModel;
  if (agent.activeSessionId) doc.activeSessionId = agent.activeSessionId;
  const disabledGroups = normalizeDisabledToolGroups(agent.disabledToolGroups);
  if (disabledGroups.length) doc.disabledToolGroups = disabledGroups;
  const avatar = normalizeAgentAvatar(agent.avatar);
  if (avatar) doc.avatar = avatar;
  if (agent.toolsEnabled === false) doc.toolsEnabled = false;
  if (agent.connectorsEnabled === false) doc.connectorsEnabled = false;
  return doc;
};

export const agentFolders = (data: UserData): Map<string, Agent> => {
  const found = new Map<string, Agent>();
  for (const profile of data.profiles)
    for (const agent of profile.agents) found.set(agent.id, agent);
  return found;
};

export type AgentStoreChanges = {
  files: StoreFileWrite[];
  removeAgents: StoreAgentRef[];
  /** Advance folder baselines only after native CAS commit succeeds. */
  commit: () => void;
};

/** Diff desired per-profile agent folders against persisted baselines into
 * one atomic store write set; baselines advance only via `commit()`. */
export const collectAgentStoreChanges = (data: UserData): AgentStoreChanges => {
  const files: StoreFileWrite[] = [];
  const removeAgents: StoreAgentRef[] = [];
  const setDocKeys = new Set<string>();
  const removeFileKeys = new Set<string>();
  const touchedPromptKeys = new Set<string>();
  const touchedExtraKeys = new Set<string>();
  const touchedReminderKeys = new Set<string>();
  const touchedVarKeys = new Set<string>();
  const removedCacheKeys = new Set<string>();

  const wantedCacheKeys = new Set<string>();
  for (const profile of data.profiles) {
    for (const agent of profile.agents) {
      const key = cacheKey(profile.id, agent.id);
      wantedCacheKeys.add(key);
      persistedOwners.set(key, { profile: profile.id, agent: agent.id });
      const base = { profile: profile.id, agent: agent.id };
      const doc = stringify(agentDoc(agent));
      if (persistedAgentDocs.get(key) !== doc) {
        files.push({ ...base, name: AGENT_DOC_FILE, contents: doc });
        setDocKeys.add(key);
      }
      const prompt = agent.systemPrompt ?? "";
      if (persistedPrompts.get(key) !== prompt) {
        files.push({ ...base, name: AGENT_PROMPT_FILE, contents: prompt });
        touchedPromptKeys.add(key);
      }
      const promptExtra = agent.systemPromptExtra;
      if (promptExtra === undefined) {
        if (persistedPromptExtras.has(key)) {
          files.push({
            ...base,
            name: AGENT_PROMPT_EXTRA_FILE,
            contents: null,
          });
          removeFileKeys.add(`${key}:${AGENT_PROMPT_EXTRA_FILE}`);
          touchedExtraKeys.add(key);
        }
      } else if (persistedPromptExtras.get(key) !== promptExtra) {
        files.push({
          ...base,
          name: AGENT_PROMPT_EXTRA_FILE,
          contents: promptExtra,
        });
        touchedExtraKeys.add(key);
      }
      const reminder = agent.reminder;
      if (reminder === undefined) {
        if (persistedReminders.has(key)) {
          files.push({ ...base, name: AGENT_REMINDER_FILE, contents: null });
          removeFileKeys.add(`${key}:${AGENT_REMINDER_FILE}`);
          touchedReminderKeys.add(key);
        }
      } else if (persistedReminders.get(key) !== reminder) {
        files.push({ ...base, name: AGENT_REMINDER_FILE, contents: reminder });
        touchedReminderKeys.add(key);
      }
      const variables = agent.variables;
      if (variables === undefined) {
        if (persistedVariables.has(key)) {
          files.push({ ...base, name: AGENT_VARIABLES_FILE, contents: null });
          removeFileKeys.add(`${key}:${AGENT_VARIABLES_FILE}`);
          touchedVarKeys.add(key);
        }
      } else if (persistedVariables.get(key) !== variables) {
        files.push({
          ...base,
          name: AGENT_VARIABLES_FILE,
          contents: variables,
        });
        touchedVarKeys.add(key);
      }
    }
  }

  for (const [key, owner] of [...persistedOwners.entries()]) {
    if (wantedCacheKeys.has(key)) continue;
    removeAgents.push({ profile: owner.profile, agent: owner.agent });
    removedCacheKeys.add(key);
  }

  const docValues = new Map<string, string>();
  const promptValues = new Map<string, string>();
  const extraValues = new Map<string, string>();
  const reminderValues = new Map<string, string>();
  const varValues = new Map<string, string>();
  for (const f of files) {
    const k = cacheKey(f.profile ?? "", f.agent);
    if (f.name === AGENT_DOC_FILE && f.contents !== null)
      docValues.set(k, f.contents);
    if (f.name === AGENT_PROMPT_FILE && f.contents !== null)
      promptValues.set(k, f.contents);
    if (f.name === AGENT_PROMPT_EXTRA_FILE && f.contents !== null)
      extraValues.set(k, f.contents);
    if (f.name === AGENT_REMINDER_FILE && f.contents !== null)
      reminderValues.set(k, f.contents);
    if (f.name === AGENT_VARIABLES_FILE && f.contents !== null)
      varValues.set(k, f.contents);
  }

  return {
    files,
    removeAgents,
    commit: () => {
      for (const [k, owner] of [...persistedOwners.entries()]) {
        if (removedCacheKeys.has(k)) {
          forgetAgentFolderDocs(owner.profile, owner.agent);
        }
      }
      for (const k of setDocKeys) {
        const v = docValues.get(k);
        if (v !== undefined) persistedAgentDocs.set(k, v);
      }
      for (const k of touchedPromptKeys) {
        const v = promptValues.get(k);
        if (v !== undefined) persistedPrompts.set(k, v);
      }
      for (const k of touchedExtraKeys) {
        const fKey = `${k}:${AGENT_PROMPT_EXTRA_FILE}`;
        if (removeFileKeys.has(fKey)) persistedPromptExtras.delete(k);
        else {
          const v = extraValues.get(k);
          if (v !== undefined) persistedPromptExtras.set(k, v);
        }
      }
      for (const k of touchedReminderKeys) {
        const fKey = `${k}:${AGENT_REMINDER_FILE}`;
        if (removeFileKeys.has(fKey)) persistedReminders.delete(k);
        else {
          const v = reminderValues.get(k);
          if (v !== undefined) persistedReminders.set(k, v);
        }
      }
      for (const k of touchedVarKeys) {
        const fKey = `${k}:${AGENT_VARIABLES_FILE}`;
        if (removeFileKeys.has(fKey)) persistedVariables.delete(k);
        else {
          const v = varValues.get(k);
          if (v !== undefined) persistedVariables.set(k, v);
        }
      }
    },
  };
};

/** One line that captures everything an agent folder holds. */
export const agentFingerprint = (agent: Agent): string =>
  JSON.stringify([
    agent.id,
    agent.name,
    agent.systemPrompt ?? "",
    agent.systemPromptExtra ?? "",
    agent.reminder ?? null,
    agent.variables ?? "",
    agent.delimiters ?? null,
    agent.legacyPattern ?? "",
    agent.defaultModel ?? null,
    agent.lastModel ?? null,
    agent.tools ?? null,
    agent.disabledToolGroups ?? null,
    agent.avatar ?? null,
    agent.toolsEnabled === false,
    agent.connectorsEnabled === false,
    agent.connectors ?? null,
    agent.activeSessionId ?? null,
  ]);

/** Write only the agent files that changed, then drop folders for agents that
 * left the list. The persona is a separate file, so a rename never rewrites
 * the text the user typed by hand. */
export const syncAgentFolders = async (data: UserData): Promise<void> => {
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
    const promptExtra = agent.systemPromptExtra;
    if (promptExtra === undefined) {
      if (persistedPromptExtras.has(id)) {
        await invoke("remove_agent_file", {
          agent: id,
          name: AGENT_PROMPT_EXTRA_FILE,
        });
        persistedPromptExtras.delete(id);
      }
    } else if (persistedPromptExtras.get(id) !== promptExtra) {
      await invoke("save_agent_file", {
        agent: id,
        name: AGENT_PROMPT_EXTRA_FILE,
        contents: promptExtra,
      });
      persistedPromptExtras.set(id, promptExtra);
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
    persistedPromptExtras.delete(id);
    persistedReminders.delete(id);
    persistedVariables.delete(id);
  }
};

/** `agent.yaml` is hand-editable, so a broken one falls back to the folder
 * id instead of dropping the agent the YAML still lists. */
const readAgentDoc = (
  raw: string | null,
): { doc: AgentDoc; migrated: boolean } | null => {
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const doc = parsed as Partial<AgentDoc> & { template?: unknown };
  if (typeof doc.name !== "string") return null;
  const placeholders = normalizeAgentPlaceholders({
    delimiters: doc.delimiters,
    legacyPattern: doc.legacyPattern,
    template: doc.template,
  });
  const next: AgentDoc = {
    name: doc.name,
    tools: cleanAgentTools(doc.tools),
    connectors: normalizeAgentConnectors(doc.connectors),
    ...placeholders,
  };
  if (typeof doc.reminderTagged === "boolean")
    next.reminderTagged = doc.reminderTagged;
  const model = cleanSelection(doc.defaultModel);
  if (model) next.defaultModel = model;
  const lastModel = cleanSelection(doc.lastModel);
  if (lastModel) next.lastModel = lastModel;
  if (typeof doc.activeSessionId === "string" && doc.activeSessionId)
    next.activeSessionId = doc.activeSessionId;
  const disabledGroups = normalizeDisabledToolGroups(doc.disabledToolGroups);
  if (disabledGroups.length) next.disabledToolGroups = disabledGroups;
  const avatar = normalizeAgentAvatar(doc.avatar);
  if (avatar) next.avatar = avatar;
  if (doc.toolsEnabled === false) next.toolsEnabled = false;
  if (doc.connectorsEnabled === false) next.connectorsEnabled = false;
  const migrated =
    doc.template !== undefined ||
    (doc.delimiters !== undefined &&
      JSON.stringify(doc.delimiters) !==
        JSON.stringify(placeholders.delimiters)) ||
    (doc.legacyPattern !== undefined &&
      doc.legacyPattern !== placeholders.legacyPattern);
  return { doc: next, migrated };
};

/** Load each agent's folder. The single-file era's inline agents come back
 * as-is and are rewritten into folders on the next save. */
export const hydrateAgents = async (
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
            if (typeof entry.systemPromptExtra === "string")
              agent.systemPromptExtra = entry.systemPromptExtra;
            if (typeof entry.reminder === "string")
              agent.reminder = entry.reminder;
            if (typeof entry.variables === "string")
              agent.variables = entry.variables;
            Object.assign(
              agent,
              normalizeAgentPlaceholders({
                delimiters: entry.delimiters,
                legacyPattern: entry.legacyPattern,
                template: entry.template,
              }),
            );
            const model = cleanSelection(entry.defaultModel);
            if (model) agent.defaultModel = model;
            const lastModel = cleanSelection(entry.lastModel);
            if (lastModel) agent.lastModel = lastModel;
            if (entry.tools) agent.tools = cleanAgentTools(entry.tools);
            if (entry.connectors)
              agent.connectors = normalizeAgentConnectors(entry.connectors);
            if (typeof entry.activeSessionId === "string")
              agent.activeSessionId = entry.activeSessionId;
            return agent;
          }
          const profileId = profile.id;
          const key = cacheKey(profileId, entry);
          persistedOwners.set(key, { profile: profileId, agent: entry });
          const [rawDoc, prompt, promptExtra, reminder, variables] =
            await Promise.all([
              invoke<string | null>("load_agent_file", {
                agent: entry,
                name: AGENT_DOC_FILE,
                profile: profileId,
              }),
              invoke<string | null>("load_agent_file", {
                agent: entry,
                name: AGENT_PROMPT_FILE,
                profile: profileId,
              }),
              invoke<string | null>("load_agent_file", {
                agent: entry,
                name: AGENT_PROMPT_EXTRA_FILE,
                profile: profileId,
              }),
              invoke<string | null>("load_agent_file", {
                agent: entry,
                name: AGENT_REMINDER_FILE,
                profile: profileId,
              }),
              invoke<string | null>("load_agent_file", {
                agent: entry,
                name: AGENT_VARIABLES_FILE,
                profile: profileId,
              }),
            ]);
          const docResult = readAgentDoc(rawDoc);
          const doc = docResult?.doc ?? null;
          if (docResult?.migrated) rewrite = true;
          const agent: Agent = { id: entry, name: doc?.name ?? entry };
          if (doc?.delimiters) agent.delimiters = { ...doc.delimiters };
          if (doc?.legacyPattern) agent.legacyPattern = doc.legacyPattern;
          if (doc?.defaultModel) agent.defaultModel = doc.defaultModel;
          if (doc?.lastModel) agent.lastModel = doc.lastModel;
          if (doc?.tools) agent.tools = doc.tools;
          if (doc?.connectors) agent.connectors = doc.connectors;
          if (doc?.activeSessionId) agent.activeSessionId = doc.activeSessionId;
          if (doc?.disabledToolGroups)
            agent.disabledToolGroups = [...doc.disabledToolGroups];
          if (doc?.avatar) agent.avatar = doc.avatar;
          if (doc?.toolsEnabled === false) agent.toolsEnabled = false;
          if (doc?.connectorsEnabled === false) agent.connectorsEnabled = false;
          if (prompt) agent.systemPrompt = prompt;
          if (promptExtra) agent.systemPromptExtra = promptExtra;
          let migratedReminder = false;
          if (reminder !== null) {
            if (doc?.reminderTagged === true) {
              const source =
                reminder === LEGACY_DEFAULT_REMINDER
                  ? DEFAULT_REMINDER
                  : reminder;
              agent.reminder = source;
              if (source !== reminder) {
                migratedReminder = true;
                rewrite = true;
              }
            } else if (
              reminder === LEGACY_DEFAULT_REMINDER ||
              reminder === DEFAULT_REMINDER
            ) {
              // Older builds auto-wrote this block without the marker. Turn it
              // off by leaving reminder unset; keeping the disk baseline in
              // persistedReminders lets collectAgentStoreChanges remove reminders.txt.
              // Explicitly tagged reminders above never take this branch.
              rewrite = true;
            } else {
              // Folders written before the tag became editable hold inner text
              // only. Wrap once, then persist the marker so a later edit that
              // removes the tags is not wrapped again.
              if (reminder && !/<system-reminder\b/i.test(reminder)) {
                agent.reminder = `<system-reminder>\n${reminder}\n</system-reminder>`;
              } else {
                agent.reminder = reminder;
              }
              migratedReminder = true;
              rewrite = true;
            }
          }
          if (variables) agent.variables = variables;
          if (doc) {
            const key = cacheKey(profile.id, entry);
            persistedAgentDocs.set(
              key,
              docResult?.migrated ? (rawDoc ?? "") : stringify(doc),
            );
            persistedPrompts.set(key, prompt ?? "");
            if (promptExtra !== null)
              persistedPromptExtras.set(key, promptExtra);
            if (reminder !== null && !migratedReminder)
              persistedReminders.set(key, reminder);
            if (variables !== null) persistedVariables.set(key, variables);
          }
          return agent;
        }),
      );
      return { ...profile, agents } as Profile;
    }),
  );
  return { data: { ...data, profiles } as UserData, rewrite };
};
