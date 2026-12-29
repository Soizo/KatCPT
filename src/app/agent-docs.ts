/** The agent folders: `agents/<id>/agent.yaml` beside the persona, its
 * free-form extra, reminder and variable script text files, hydrated on load
 * and synced on write. */

import { invoke } from "@tauri-apps/api/core";
import { parse, stringify } from "yaml";
import { DEFAULT_REMINDER, type PromptDelimiters } from "./prompt-template";
import {
  normalizeAgentTools as cleanAgentTools,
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

/** What `agents/<id>/agent.yaml` holds: everything but the persona, its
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

/** What the agent folders already hold, so a write touches only the agents
 * that changed and never clobbers a hand-edited persona. */
const persistedAgentDocs = new Map<string, string>();
const persistedPrompts = new Map<string, string>();
const persistedPromptExtras = new Map<string, string>();
const persistedReminders = new Map<string, string>();
const persistedVariables = new Map<string, string>();

/** A fresh load forgets the folder baselines; hydrateAgents re-seeds them. */
export const resetAgentDocs = () => {
  persistedAgentDocs.clear();
  persistedPrompts.clear();
  persistedPromptExtras.clear();
  persistedReminders.clear();
  persistedVariables.clear();
};

/** A renamed folder keeps its persisted baselines under the new id. */
export const rekeyAgentDocs = (oldId: string, newId: string) => {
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
  const promptExtra = persistedPromptExtras.get(oldId);
  if (promptExtra !== undefined) {
    persistedPromptExtras.delete(oldId);
    persistedPromptExtras.set(newId, promptExtra);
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
};

/** `agents/<id>/agent.yaml`: the id is the folder name, the persona lives in
 * `system.txt` next to it, its free-form extra in `system-extra.txt`, the
 * standing reminder in `reminders.txt`, and the optional variable script in
 * `variables.ts`. */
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
  return doc;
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
    agent.connectors ?? null,
    agent.activeSessionId ?? null,
  ]);

export const agentFolders = (data: UserData): Map<string, Agent> => {
  const found = new Map<string, Agent>();
  for (const profile of data.profiles)
    for (const agent of profile.agents) found.set(agent.id, agent);
  return found;
};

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
          const [rawDoc, prompt, promptExtra, reminder, variables] =
            await Promise.all([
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
                name: AGENT_PROMPT_EXTRA_FILE,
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
              // persistedReminders lets syncAgentFolders remove reminders.txt.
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
            // A migrated doc is already canonical in memory while disk still
            // holds legacy keys: seed the raw baseline so sync rewrites it.
            persistedAgentDocs.set(
              entry,
              docResult?.migrated ? (rawDoc ?? "") : stringify(doc),
            );
            persistedPrompts.set(entry, prompt ?? "");
            if (promptExtra !== null)
              persistedPromptExtras.set(entry, promptExtra);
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
