/** The project's tool catalogue. Preferences edits an agent's defaults and the
 * composer menu overrides them per session; both lists render from here so a
 * new tool appears in both places without another switch. */

import type { AgentConnectors, Prefs } from "./user-data-schema";

export type ToolDefinition = {
  id: string;
  labelKey: string;
  defaultEnabled: boolean;
};

export const TOOL_DEFINITIONS = [
  { id: "websearch", labelKey: "agent.tool.websearch", defaultEnabled: true },
  { id: "fetch", labelKey: "agent.tool.webfetch", defaultEnabled: true },
  { id: "python", labelKey: "agent.tool.python", defaultEnabled: false },
  { id: "git", labelKey: "agent.tool.git", defaultEnabled: false },
  { id: "filesRead", labelKey: "agent.tool.filesRead", defaultEnabled: true },
  {
    id: "filesWrite",
    labelKey: "agent.tool.filesWrite",
    defaultEnabled: false,
  },
  {
    id: "filesDelete",
    labelKey: "agent.tool.filesDelete",
    defaultEnabled: false,
  },
  { id: "recall", labelKey: "agent.tool.recall", defaultEnabled: true },
  { id: "media", labelKey: "agent.tool.media", defaultEnabled: true },
  { id: "question", labelKey: "agent.tool.question", defaultEnabled: true },
] as const satisfies readonly ToolDefinition[];

export type ToolId = (typeof TOOL_DEFINITIONS)[number]["id"];
export const TOOL_GROUPS: readonly {
  id: string;
  labelKey: string;
  tools: readonly ToolId[];
}[] = [
  {
    id: "web",
    labelKey: "agent.toolGroup.web",
    tools: ["websearch", "fetch"],
  },
  {
    id: "files",
    labelKey: "agent.toolGroup.files",
    tools: ["filesRead", "filesWrite", "filesDelete"],
  },
  {
    id: "dev",
    labelKey: "agent.toolGroup.dev",
    tools: ["python", "git"],
  },
  {
    id: "general",
    labelKey: "agent.toolGroup.general",
    tools: ["recall", "media", "question"],
  },
];
/** Group master switches only pause tools at run time; per-tool flags stay
 * untouched so re-enabling a group restores each tool's own state. */
export const normalizeDisabledToolGroups = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  const valid = new Set(TOOL_GROUPS.map((group) => group.id));
  return [
    ...new Set(
      value.filter(
        (id): id is string => typeof id === "string" && valid.has(id),
      ),
    ),
  ];
};

export const applyToolGroupMask = (
  tools: AgentTools,
  disabledGroups?: readonly string[],
): AgentTools => {
  if (!disabledGroups?.length) return tools;
  const paused = new Set(disabledGroups);
  const next = { ...tools };
  for (const group of TOOL_GROUPS) {
    if (paused.has(group.id)) {
      for (const id of group.tools) next[id] = false;
    }
  }
  return next;
};

/** Master Tools valve: disables all tools at run time while keeping each
 * tool's stored boolean untouched. */
export const applyToolsValve = (
  tools: AgentTools,
  enabled: boolean,
): AgentTools => {
  if (enabled) return tools;
  return Object.fromEntries(toolIds.map((id) => [id, false])) as AgentTools;
};

export type AgentTools = Record<ToolId, boolean>;
/** A session only stores the tools it changed away from the agent default. */
export type ToolOverrides = Partial<AgentTools>;

const LEGACY_TOOL_IDS = [
  "websearch",
  "fetch",
  "python",
  "files",
  "recall",
  "media",
  "question",
] as const;
type LegacyToolId = (typeof LEGACY_TOOL_IDS)[number];

/** The seven-switch era seeded every switch on. Stored agents and session
 * overrides from that era keep those effective permissions when migrated. */
export const LEGACY_DEFAULT_TOOLS: Record<LegacyToolId, boolean> = {
  websearch: true,
  fetch: true,
  python: true,
  files: true,
  recall: true,
  media: true,
  question: true,
};

const toolIds = TOOL_DEFINITIONS.map((definition) => definition.id);

export const DEFAULT_TOOLS: AgentTools = Object.fromEntries(
  TOOL_DEFINITIONS.map((definition) => [
    definition.id,
    definition.defaultEnabled,
  ]),
) as AgentTools;

const recordOf = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const legacyToolsOf = (
  source: Record<string, unknown>,
): Record<LegacyToolId, boolean> => {
  const legacy = { ...LEGACY_DEFAULT_TOOLS };
  for (const id of LEGACY_TOOL_IDS) {
    const next = source[id];
    if (typeof next === "boolean") legacy[id] = next;
  }
  return legacy;
};

/** Expand the legacy switches without losing what they actually permitted:
 * legacy `python` also gated git, and legacy `files` gated all file actions. */
const expandLegacyTools = (
  legacy: Record<LegacyToolId, boolean>,
): AgentTools => ({
  websearch: legacy.websearch,
  fetch: legacy.fetch,
  python: legacy.python,
  git: legacy.python,
  filesRead: legacy.files,
  filesWrite: legacy.files,
  filesDelete: legacy.files,
  recall: legacy.recall,
  media: legacy.media,
  question: legacy.question,
});

/** A new-format agent block carries one of the split file keys and starts from
 * the safe defaults. Legacy blocks (and absent ones) expand the old switches
 * so an existing agent never silently gains or loses permissions. Explicit
 * boolean new keys win over legacy expansion in mixed hand-written objects. */
export const normalizeAgentTools = (value: unknown): AgentTools => {
  const source = recordOf(value) ?? {};
  const isCurrent = ["filesRead", "filesWrite", "filesDelete"].some((id) =>
    Object.hasOwn(source, id),
  );
  const tools = isCurrent
    ? { ...DEFAULT_TOOLS }
    : expandLegacyTools(legacyToolsOf(source));
  for (const definition of TOOL_DEFINITIONS) {
    const next = source[definition.id];
    if (typeof next === "boolean") tools[definition.id] = next;
  }
  return tools;
};

/** Legacy sparse session overrides keep the old switch semantics: `python`
 * expands to python + git and `files` to the three file switches. Explicit
 * boolean new keys win on mixed objects; unknown or non-boolean keys drop. */
export const normalizeToolOverrides = (value: unknown): ToolOverrides => {
  const source = recordOf(value);
  if (!source) return {};
  const overrides: ToolOverrides = {};
  if (typeof source.python === "boolean") {
    overrides.python = source.python;
    overrides.git = source.python;
  }
  if (typeof source.files === "boolean") {
    overrides.filesRead = source.files;
    overrides.filesWrite = source.files;
    overrides.filesDelete = source.files;
  }
  for (const definition of TOOL_DEFINITIONS) {
    const next = source[definition.id];
    if (typeof next === "boolean") overrides[definition.id] = next;
  }
  return overrides;
};

/** Current (V2) sparse session overrides: only boolean values for the ten
 * catalogue IDs, stored verbatim without expanding sibling switches. */
export const normalizeToolOverridesV2 = (value: unknown): ToolOverrides => {
  const source = recordOf(value);
  if (!source) return {};
  const overrides: ToolOverrides = {};
  for (const definition of TOOL_DEFINITIONS) {
    const next = source[definition.id];
    if (typeof next === "boolean") overrides[definition.id] = next;
  }
  return overrides;
};

/** The agent default with the session's changes on top. */
export const effectiveTools = (
  defaults: AgentTools | undefined,
  overrides: ToolOverrides | undefined,
): AgentTools => ({
  ...DEFAULT_TOOLS,
  ...(defaults ?? {}),
  ...(overrides ?? {}),
});

export type ConnectorOverrides = Partial<AgentConnectors>;

export const normalizeConnectorOverrides = (
  value: unknown,
): ConnectorOverrides => {
  const source = recordOf(value);
  if (!source) return {};
  const next: ConnectorOverrides = {};
  for (const id of ["github", "mail", "gmail"] as const) {
    if (typeof source[id] === "boolean") next[id] = source[id];
  }
  return next;
};

export const effectiveAgentConnectors = (
  defaults: AgentConnectors,
  overrides?: ConnectorOverrides,
): AgentConnectors => ({ ...defaults, ...(overrides ?? {}) });

/** True while at least one catalogue switch is on. The runtime omits the whole
 * tool block only when every switch and every connector is off
 * (`hasEnabledTools(tools) || connects.length > 0`). */
export const hasEnabledTools = (tools: AgentTools): boolean =>
  toolIds.some((id) => tools[id]);

/** Model-facing names per switch. `filesWrite` maps to its write actions here;
 * write permission also ships `read` at runtime (and in modelToolNames) so
 * read-before-write has a model-facing read tool to use. */
const MODEL_TOOL_NAMES: Record<ToolId, readonly string[]> = {
  websearch: ["web_search"],
  fetch: ["webfetch"],
  python: ["python"],
  git: ["git"],
  filesRead: ["read"],
  filesWrite: ["write", "edit"],
  filesDelete: ["delete_file"],
  recall: ["recall"],
  media: ["media"],
  question: ["question"],
};

/** The connectors this agent may use: the profile has at least one enabled
 * connection (for Mail: with server and username filled) and the agent
 * allows it. Names match the tool each connector offers. */
export const enabledConnectors = (
  connectors: AgentConnectors,
  connect: Prefs["connect"],
): string[] => [
  ...(connect.github.enabled && connectors.github ? ["github"] : []),
  ...(connect.mail.accounts.some(
    (a) => a.enabled && a.server.trim() && a.username.trim(),
  ) && connectors.mail
    ? ["mail"]
    : []),
  ...(connect.gmail.accounts.some((a) => a.enabled) && connectors.gmail
    ? ["gmail"]
    : []),
];

/** The model-facing tool list for the `{{tools}}` variable: catalogue order,
 * deduplicated in first-seen order, connectors last in fixed order (github,
 * mail, gmail) while profile connection and agent allowance both hold.
 * Matches the tools the run mounts: filesWrite includes read (deduplicated
 * when filesRead is also on). Configured view; models without tool calling
 * still drop the whole block. */
export const modelToolNames = (
  tools: AgentTools,
  enabledConnectors: readonly string[],
): string[] => {
  const active = new Set(enabledConnectors);
  return [
    ...new Set([
      ...TOOL_DEFINITIONS.flatMap((definition): string[] => {
        if (!tools[definition.id]) return [];
        if (definition.id === "filesWrite")
          return ["read", ...MODEL_TOOL_NAMES.filesWrite];
        return [...MODEL_TOOL_NAMES[definition.id]];
      }),
      ...(active.has("github") ? ["github"] : []),
      ...(active.has("mail") ? ["mail"] : []),
      ...(active.has("gmail") ? ["gmail"] : []),
    ]),
  ];
};
