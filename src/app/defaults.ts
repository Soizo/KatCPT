/** Software-owned seeds: what a fresh install starts with. Once seeded, the
 * stored copy is the user's own and lives in user-data.ts, not here. */

import type { Prefs, UserData } from "./user-data";

export const DEFAULT_PREFS: Prefs = {
  sidebarCollapsed: false,
  theme: "system",
  language: "en",
};

/** Software-seeded catalog; the stored copy is the user's own from then on. */
export const DEFAULT_AGENTS = [
  { id: "kat", name: "Kat" },
  { id: "scholar", name: "Scholar" },
  { id: "coder", name: "Coder" },
];

export const seed = (): UserData => ({
  profiles: [
    {
      id: "default",
      name: "Default",
      prefs: { ...DEFAULT_PREFS },
      agents: DEFAULT_AGENTS.map((a) => ({ ...a })),
      activeAgentId: DEFAULT_AGENTS[0].id,
      providers: [],
    },
  ],
  activeProfileId: "default",
});
