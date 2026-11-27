/** User-owned state: settings, agents, and — once they land — sessions and
 * credentials. The app body (registry components and the shell) keeps no user
 * state of its own; every read and write goes through this module, under one
 * key prefix so user data can be exported or cleared whole. The only other
 * reader is the pre-paint theme script in index.html, which must run before
 * modules load. */

const PREFIX = "katcpt:";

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
};

const DEFAULT_PREFS: Prefs = { sidebarCollapsed: false, theme: "system" };

export const readPrefs = (): Prefs => ({
  ...DEFAULT_PREFS,
  ...load<Partial<Prefs>>("prefs"),
});

export const writePrefs = (prefs: Prefs) => save("prefs", prefs);

export type Agent = { id: string; name: string };

/** Software-seeded catalog; the stored copy is the user's own from then on. */
const DEFAULT_AGENTS: Agent[] = [
  { id: "kat", name: "Kat" },
  { id: "scholar", name: "Scholar" },
  { id: "coder", name: "Coder" },
];

export type AgentState = { catalog: Agent[]; selectedId: string };

const DEFAULT_AGENT_STATE: AgentState = {
  catalog: DEFAULT_AGENTS,
  selectedId: DEFAULT_AGENTS[0].id,
};

export const readAgents = (): AgentState => {
  const stored = load<AgentState>("agents");
  return stored?.catalog?.length ? stored : DEFAULT_AGENT_STATE;
};

export const writeAgents = (state: AgentState) => save("agents", state);

// Reserved slots: "sessions" (threads and messages) and "credentials" join
// this module when those features land; nothing else may persist them.
