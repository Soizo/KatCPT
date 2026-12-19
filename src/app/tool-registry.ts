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
  { id: "python", labelKey: "agent.tool.python", defaultEnabled: true },
  { id: "files", labelKey: "agent.tool.files", defaultEnabled: true },
  { id: "recall", labelKey: "agent.tool.recall", defaultEnabled: true },
  { id: "media", labelKey: "agent.tool.media", defaultEnabled: true },
  { id: "question", labelKey: "agent.tool.question", defaultEnabled: true },
] as const satisfies readonly ToolDefinition[];

export type ToolId = (typeof TOOL_DEFINITIONS)[number]["id"];
export type AgentTools = Record<ToolId, boolean>;
/** A session only stores the tools it changed away from the agent default. */
export type ToolOverrides = Partial<AgentTools>;

const toolIds = TOOL_DEFINITIONS.map((definition) => definition.id);

export const DEFAULT_TOOLS: AgentTools = Object.fromEntries(
  TOOL_DEFINITIONS.map((definition) => [
    definition.id,
    definition.defaultEnabled,
  ]),
) as AgentTools;

/** Hand-edited switches stay usable: missing or non-boolean values fall back
 * to the default, so an old agent comes back with every tool on. */
export const normalizeAgentTools = (value: unknown): AgentTools => {
  const source =
    typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : {};
  const tools = { ...DEFAULT_TOOLS };
  for (const definition of TOOL_DEFINITIONS) {
    const next = source[definition.id];
    if (typeof next === "boolean") tools[definition.id as ToolId] = next;
  }
  return tools;
};

/** A session override is sparse: only booleans for known tools survive. */
export const normalizeToolOverrides = (value: unknown): ToolOverrides => {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return {};
  const source = value as Record<string, unknown>;
  const tools: ToolOverrides = {};
  for (const definition of TOOL_DEFINITIONS) {
    const next = source[definition.id];
    if (typeof next === "boolean") tools[definition.id as ToolId] = next;
  }
  return tools;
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

/** True while at least one tool is enabled; the runtime omits the whole tool
 * block when every switch is off. */
export const hasEnabledTools = (tools: AgentTools): boolean =>
  toolIds.some((id) => tools[id as ToolId]);

/** The names each catalogue switch registers with the model. One switch can
 * offer several tools (python ships git, files ships the fs bundle). */
const MODEL_TOOL_NAMES: Record<ToolId, readonly string[]> = {
  websearch: ["web_search"],
  fetch: ["webfetch"],
  python: ["python", "git"],
  files: ["read", "write", "edit", "delete_file"],
  recall: ["recall"],
  media: ["media"],
  question: ["question"],
};

/** The connectors this agent may use: the profile connection is on and the
 * agent allows it. Names match the tool each connector offers. */
export const enabledConnectors = (
  connectors: AgentConnectors,
  connect: Prefs["connect"],
): string[] => [
  ...(connect.github.enabled && connectors.github ? ["github"] : []),
];

/** The model-facing tool list for the `{{tools}}` variable: catalogue order,
 * github last while the profile connection and the agent both allow it. This
 * is the configured view; the run still drops the block for models without
 * tool calling. */
export const modelToolNames = (
  tools: AgentTools,
  githubEnabled: boolean,
): string[] => [
  ...TOOL_DEFINITIONS.flatMap((definition) =>
    tools[definition.id] ? MODEL_TOOL_NAMES[definition.id] : [],
  ),
  ...(githubEnabled ? ["github"] : []),
];
