/** Store regression tests: the write path, the agent folders, transcript
 * replay, flush coalescing, failure retry and compaction, all against a
 * mocked Rust byte-mover. */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { parse } from "yaml";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { DEFAULT_PREFS, DEMO_PROVIDER } from "./defaults";
import {
  exportUserData,
  getProviderKey,
  gmailAccountRefFor,
  hasProviderKey,
  initUserData,
  invalidateSessionLogCache,
  mailAccountRefFor,
  profileKeysToDelete,
  providerKeyRef,
  readAgents,
  readPrefs,
  readProviders,
  readSessionFormatted,
  readSessionMessages,
  readSessionMeta,
  readSessions,
  readUserData,
  refreshSessionIndex,
  rememberAgentModel,
  rememberSessionModel,
  removeAgent,
  removeSession,
  reloadUserData,
  removeProviderKey,
  renameAgentId,
  setProviderKey,
  subscribeUserData,
  syncUserDataFromDisk,
  userDataLoadFailed,
  userDataSaveFailed,
  writeActiveSessionId,
  writeAgents,
  writePrefs,
  writeProviders,
  writeSessionMeta,
  writeSessionMessages,
  type Provider,
  type SessionMeta,
  type SessionRepository,
} from "./user-data";
import { loadSessionIndex } from "./session-index";

const mockInvoke = vi.mocked(invoke);

let yamlDoc: string | null;
/** `agents/<file>` → contents. */
const agentFiles = new Map<string, string>();
/** `agents/<agent>/sessions/<session>/<file>` → contents. */
const sessionFiles = new Map<string, string>();
/** Pre-layout flat folders: `sessions/<session>/<file>` → contents. */
const legacyFiles = new Map<string, string>();
const keychain = new Map<string, string>();
/** Session folders deleted in this simulated process; later writes refuse. */
const deletedSessions = new Set<string>();
let appendFailures = 0;
let saveSessionFailures = 0;
let removeSessionFailures = 0;
const calls: { cmd: string; args: Record<string, unknown> }[] = [];

const saves = () => calls.filter((c) => c.cmd === "save_user_store");
const appends = () => calls.filter((c) => c.cmd === "append_session_file");
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const meta = (id: string, agentId = "kat") =>
  JSON.stringify({ id, agentId, title: "T", createdAt: 1 });

const putSession = (
  agentId: string,
  id: string,
  contents = meta(id, agentId),
) => sessionFiles.set(`${agentId}/${id}/session.json`, contents);

const pairs = (): [string, string][] => {
  const found = new Set<string>();
  for (const key of sessionFiles.keys()) {
    const [agent, session, name] = key.split("/");
    if (agent && session && name) found.add(`${agent}/${session}`);
  }
  return [...found].sort().map((pair) => pair.split("/") as [string, string]);
};

const legacyIds = () => [
  ...new Set([...legacyFiles.keys()].map((key) => key.split("/")[0])),
];

const within = (dir: string) =>
  [...sessionFiles.entries()].filter(([key]) => key.startsWith(`${dir}/`));

const mockBackend = async (cmd: string, args?: unknown): Promise<unknown> => {
  const a = (args ?? {}) as Record<string, unknown>;
  calls.push({ cmd, args: a });
  const agent = a.agent as string;
  const session = a.session as string;
  const name = a.name as string;
  const key = `${agent}/${session}/${name}`;
  switch (cmd) {
    case "load_user_data":
      return yamlDoc;
    case "save_user_data":
      yamlDoc = a.contents as string;
      return null;
    case "migrate_profile_folders":
      return null;
    case "save_user_store": {
      const expected = (a.expectedYaml as string | null) ?? null;
      if (yamlDoc !== expected) return false;
      yamlDoc = a.contents as string;
      const files = (a.files ?? []) as {
        agent: string;
        name: string;
        contents: string | null;
      }[];
      for (const f of files) {
        if (f.contents === null) agentFiles.delete(`${f.agent}/${f.name}`);
        else agentFiles.set(`${f.agent}/${f.name}`, f.contents);
      }
      for (const r of (a.removeAgents ?? []) as { agent: string }[]) {
        for (const k of [...agentFiles.keys()])
          if (k.startsWith(`${r.agent}/`)) agentFiles.delete(k);
      }
      return true;
    }
    case "load_agent_file":
      return agentFiles.get(`${agent}/${name}`) ?? null;
    case "save_agent_file":
      agentFiles.set(`${agent}/${name}`, a.contents as string);
      return null;
    case "remove_agent_file":
      agentFiles.delete(`${agent}/${name}`);
      return null;
    case "remove_agent":
      for (const k of [...agentFiles.keys()])
        if (k.startsWith(`${agent}/`)) agentFiles.delete(k);
      for (const k of [...sessionFiles.keys()])
        if (k.startsWith(`${agent}/`)) sessionFiles.delete(k);
      return null;
    case "rename_agent": {
      const from = a.from as string;
      const to = a.to as string;
      for (const k of [...agentFiles.keys()])
        if (k.startsWith(`${from}/`)) {
          agentFiles.set(k.replace(`${from}/`, `${to}/`), agentFiles.get(k)!);
          agentFiles.delete(k);
        }
      for (const k of [...sessionFiles.keys()])
        if (k.startsWith(`${from}/`)) {
          sessionFiles.set(
            k.replace(`${from}/`, `${to}/`),
            sessionFiles.get(k)!,
          );
          sessionFiles.delete(k);
        }
      return null;
    }
    case "list_sessions":
      return pairs();
    case "load_session_file":
      return sessionFiles.get(key) ?? null;
    case "save_session_file":
      if (deletedSessions.has(`${agent}/${session}`))
        throw new Error("session was deleted");
      if (saveSessionFailures > 0) {
        saveSessionFailures--;
        throw new Error("disk full");
      }
      sessionFiles.set(key, a.contents as string);
      return null;
    case "replace_session_file_if_unchanged":
      if (deletedSessions.has(`${agent}/${session}`))
        throw new Error("session was deleted");
      if (
        sessionFiles.get(key) === undefined ||
        sessionFiles.get(key) !== (a.expected as string)
      )
        return false;
      if (saveSessionFailures > 0) {
        saveSessionFailures--;
        throw new Error("disk full");
      }
      sessionFiles.set(key, a.contents as string);
      return true;
    case "append_session_file":
      if (deletedSessions.has(`${agent}/${session}`))
        throw new Error("session was deleted");
      if (appendFailures > 0) {
        appendFailures--;
        throw new Error("disk full");
      }
      sessionFiles.set(key, (sessionFiles.get(key) ?? "") + a.contents);
      return null;
    case "remove_session_file":
      sessionFiles.delete(key);
      return null;
    case "remove_session":
      if (removeSessionFailures > 0) {
        removeSessionFailures--;
        throw new Error("permission denied removing session");
      }
      deletedSessions.add(`${agent}/${session}`);
      for (const k of [...sessionFiles.keys()])
        if (k.startsWith(`${agent}/${session}/`)) sessionFiles.delete(k);
      return null;
    case "sessions_size":
      return within(`${agent}/${session}`).reduce(
        (total, [, contents]) => total + contents.length,
        0,
      );
    case "list_legacy_sessions":
      return legacyIds();
    case "load_legacy_session_file":
      return legacyFiles.get(`${session}/${name}`) ?? null;
    case "move_legacy_session":
      for (const k of [...legacyFiles.keys()])
        if (k.startsWith(`${session}/`)) {
          sessionFiles.set(`${agent}/${k}`, legacyFiles.get(k)!);
          legacyFiles.delete(k);
        }
      return null;
    case "set_secret":
      keychain.set(a.reference as string, a.secret as string);
      return null;
    case "has_secret":
      return keychain.has(a.reference as string);
    case "get_secret":
      return keychain.get(a.reference as string) ?? null;
    case "remove_secret":
      keychain.delete(a.reference as string);
      return null;
    default:
      return null;
  }
};

beforeEach(async () => {
  yamlDoc = null;
  agentFiles.clear();
  sessionFiles.clear();
  legacyFiles.clear();
  keychain.clear();
  deletedSessions.clear();
  appendFailures = 0;
  saveSessionFailures = 0;
  removeSessionFailures = 0;
  calls.length = 0;
  mockInvoke.mockImplementation(mockBackend);
  await initUserData();
});

describe("user-data write path", () => {
  it("skips the mount-time echo but persists real changes and emits", async () => {
    const baseline = saves().length;
    writePrefs(readPrefs());
    await tick();
    expect(saves()).toHaveLength(baseline);

    let emitted = 0;
    const unsubscribe = subscribeUserData(() => emitted++);
    writePrefs({ ...readPrefs(), theme: "dark" });
    await vi.waitFor(() => expect(saves()).toHaveLength(baseline + 1));
    expect(emitted).toBeGreaterThan(0);
    expect(yamlDoc).toContain("dark");
    unsubscribe();
  });

  it("re-reads the document another window wrote", async () => {
    const baseline = saves().length;
    writePrefs({ ...readPrefs(), theme: "dark" });
    await vi.waitFor(() => expect(saves()).toHaveLength(baseline + 1));
    expect(yamlDoc).toContain("theme: dark");

    yamlDoc = yamlDoc!.replace("theme: dark", "theme: light");
    await syncUserDataFromDisk();
    expect(readPrefs().theme).toBe("light");
  });

  it("force-syncs agent-only file edits even when root YAML is unchanged", async () => {
    await initUserData();
    const yamlBefore = yamlDoc;
    const rawDoc = agentFiles.get("kat/agent.yaml")!;
    agentFiles.set(
      "kat/agent.yaml",
      rawDoc.replace(/^name:.*$/m, "name: Renamed Cat"),
    );
    await syncUserDataFromDisk();
    expect(readAgents().agents[0]?.name).not.toBe("Renamed Cat");
    await syncUserDataFromDisk(true);
    expect(readAgents().agents[0]?.name).toBe("Renamed Cat");
    expect(yamlDoc).toBe(yamlBefore);
  });

  it("persists the active session id in the agent's own file", async () => {
    const baseline = saves().length;
    writeActiveSessionId("kat", "s1");
    await vi.waitFor(() => expect(saves()).toHaveLength(baseline + 1));
    expect(agentFiles.get("kat/agent.yaml")).toContain("s1");
  });

  it("runs on seeds and flags a hand-broken file", async () => {
    yamlDoc = "profiles: [unclosed";
    await initUserData();
    expect(userDataLoadFailed()).toBe(true);
    expect(readPrefs().theme).toBe("system");
  });

  it("repairs unknown pref values and dangling ids on read", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    prefs:",
      "      theme: banana",
      "      language: xx",
      "    agents: [kat]",
      "    activeAgentId: ghost",
      "activeProfileId: ghost",
    ].join("\n");
    await initUserData();
    expect(userDataLoadFailed()).toBe(false);
    expect(readPrefs().theme).toBe("system");
    expect(readPrefs().language).toBe("en");
    expect(readUserData().activeProfileId).toBe("default");
    expect(readAgents().activeAgentId).toBe("kat");
  });

  it("flags a structurally broken profile instead of guessing", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    agents: []",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    await initUserData();
    expect(userDataLoadFailed()).toBe(true);
  });
});

describe("agent folders", () => {
  it("writes one folder per agent, the persona in its own text file", async () => {
    const state = readAgents();
    writeAgents({
      ...state,
      agents: state.agents.map((a) =>
        a.id === "kat" ? { ...a, systemPrompt: "# Kat\nBe concise." } : a,
      ),
    });
    await vi.waitFor(() =>
      expect(agentFiles.get("kat/system.txt")).toContain("Be concise."),
    );
    expect(agentFiles.get("kat/agent.yaml")).toContain("name: Kat");
    // The YAML keeps ids and order, never the persona text.
    expect(yamlDoc).toContain("agents:");
    expect(yamlDoc).not.toContain("Be concise.");
    await initUserData();
    expect(readAgents().agents.find((a) => a.id === "kat")?.systemPrompt).toBe(
      "# Kat\nBe concise.",
    );
  });

  it("writes reminder and delimiters beside persona and archives legacy variables", async () => {
    const state = readAgents();
    writeAgents({
      ...state,
      agents: state.agents.map((a) =>
        a.id === "kat"
          ? {
              ...a,
              systemPrompt: "You are [[name]].",
              reminder: "Stay as [[name]].",
              variables: "return { name: ctx.agent.name };",
              delimiters: { open: "[[", close: "]]" },
            }
          : a,
      ),
    });
    await vi.waitFor(() => {
      expect(agentFiles.get("kat/reminders.txt")).toBe("Stay as [[name]].");
      expect(agentFiles.get("kat/variables.ts")).toContain("ctx.agent.name");
      expect(agentFiles.get("kat/agent.yaml")).toContain("delimiters:");
    });
    await initUserData();
    const agent = readAgents().agents.find((a) => a.id === "kat");
    expect(agent?.reminder).toBe("Stay as [[name]].");
    expect(agent?.variables).toContain("ctx.agent.name");
    expect(agent?.delimiters).toEqual({ open: "[[", close: "]]" });
  });

  it("wraps a legacy inner-only reminder once and records the marker", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    agentFiles.set("kat/agent.yaml", "name: Kat\n");
    agentFiles.set("kat/reminders.txt", "Stay as {{name}}.");
    await initUserData();
    const wrapped = "<system-reminder>\nStay as {{name}}.\n</system-reminder>";
    expect(readAgents().agents.find((a) => a.id === "kat")?.reminder).toBe(
      wrapped,
    );
    await vi.waitFor(() => {
      expect(agentFiles.get("kat/reminders.txt")).toBe(wrapped);
      expect(agentFiles.get("kat/agent.yaml")).toContain(
        "reminderTagged: true",
      );
    });
  });

  it("removes the reminder and script files when reset", async () => {
    const state = readAgents();
    writeAgents({
      ...state,
      agents: state.agents.map((a) =>
        a.id === "kat"
          ? { ...a, reminder: "Stay.", variables: "return {};" }
          : a,
      ),
    });
    await vi.waitFor(() => {
      expect(agentFiles.get("kat/reminders.txt")).toBe("Stay.");
      expect(agentFiles.get("kat/variables.ts")).toBe("return {};");
    });

    const next = readAgents();
    writeAgents({
      ...next,
      agents: next.agents.map((a) =>
        a.id === "kat"
          ? { ...a, reminder: undefined, variables: undefined }
          : a,
      ),
    });
    await vi.waitFor(() => {
      expect(agentFiles.has("kat/reminders.txt")).toBe(false);
      expect(agentFiles.has("kat/variables.ts")).toBe(false);
    });
    await initUserData();
    const agent = readAgents().agents.find((a) => a.id === "kat");
    expect(agent?.reminder).toBeUndefined();
    expect(agent?.variables).toBeUndefined();
  });

  it("loads the name and persona from the agent's folder", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    agentFiles.set("kat/agent.yaml", "name: Kat\n");
    agentFiles.set("kat/system.txt", "Be kind.");
    await initUserData();
    expect(readAgents().agents).toEqual([
      {
        id: "kat",
        name: "Kat",
        systemPrompt: "Be kind.",
        tools: {
          websearch: true,
          fetch: true,
          python: true,
          git: true,
          filesRead: true,
          filesWrite: true,
          filesDelete: true,
          recall: true,
          media: true,
          question: true,
        },
        connectors: { github: true, mail: true, gmail: true },
      },
    ]);
  });

  it("round-trips the agent tools switches through agent.yaml", async () => {
    const switches = {
      websearch: false,
      fetch: true,
      python: false,
      git: true,
      filesRead: false,
      filesWrite: true,
      filesDelete: false,
      recall: false,
      media: true,
      question: false,
    };
    const state = readAgents();
    writeAgents({
      ...state,
      agents: state.agents.map((a) =>
        a.id === "kat" ? { ...a, tools: { ...switches } } : a,
      ),
    });
    await vi.waitFor(() =>
      expect(agentFiles.get("kat/agent.yaml")).toContain("websearch: false"),
    );

    await initUserData();
    expect(readAgents().agents.find((a) => a.id === "kat")?.tools).toEqual(
      switches,
    );
  });

  it("round-trips the agent connector switches through agent.yaml", async () => {
    const state = readAgents();
    writeAgents({
      ...state,
      agents: state.agents.map((a) =>
        a.id === "kat"
          ? { ...a, connectors: { github: false, mail: false, gmail: true } }
          : a,
      ),
    });
    await vi.waitFor(() =>
      expect(agentFiles.get("kat/agent.yaml")).toContain("github: false"),
    );

    await initUserData();
    expect(readAgents().agents.find((a) => a.id === "kat")?.connectors).toEqual(
      {
        github: false,
        mail: false,
        gmail: true,
      },
    );
  });

  it("fills the connector block on an agent stored without one", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    agentFiles.set("kat/agent.yaml", "name: Kat\n");
    await initUserData();
    expect(readAgents().agents[0].connectors).toEqual({
      github: true,
      mail: true,
      gmail: true,
    });
  });

  it("repairs non-boolean and legacy partial connector blocks to defaults", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    agentFiles.set(
      "kat/agent.yaml",
      "name: Kat\nconnectors:\n  github: 42\n  mail: false\n",
    );
    await initUserData();
    expect(readAgents().agents[0].connectors).toEqual({
      github: true,
      mail: false,
      gmail: true,
    });
  });

  it("fills every tool on an agent stored without a tools block", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    agentFiles.set("kat/agent.yaml", "name: Kat\n");
    await initUserData();
    expect(readAgents().agents[0].tools).toEqual({
      websearch: true,
      fetch: true,
      python: true,
      git: true,
      filesRead: true,
      filesWrite: true,
      filesDelete: true,
      recall: true,
      media: true,
      question: true,
    });
  });

  it("repairs non-boolean tool values to the default", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    agentFiles.set(
      "kat/agent.yaml",
      "name: Kat\ntools:\n  websearch: 42\n  fetch: false\n",
    );
    await initUserData();
    expect(readAgents().agents[0].tools).toEqual({
      websearch: true,
      fetch: false,
      python: true,
      git: true,
      filesRead: true,
      filesWrite: true,
      filesDelete: true,
      recall: true,
      media: true,
      question: true,
    });
  });

  it("falls back to the folder id when agent.yaml is missing or broken", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    // The seed run in beforeEach wrote the default persona into the folder;
    // this test isolates the broken-yaml fallback, so the folder starts empty.
    agentFiles.clear();
    agentFiles.set("kat/agent.yaml", "- not\n- a\n- doc\n");
    await initUserData();
    expect(readAgents().agents).toEqual([
      {
        id: "kat",
        name: "kat",
        tools: {
          websearch: true,
          fetch: true,
          python: true,
          git: true,
          filesRead: true,
          filesWrite: true,
          filesDelete: true,
          recall: true,
          media: true,
          question: true,
        },
        connectors: { github: true, mail: true, gmail: true },
      },
    ]);
  });

  it("moves single-file era agents into folders on load", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    agents:",
      "      - id: kat",
      "        name: Kat",
      "        systemPrompt: Hi",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    await initUserData();
    await vi.waitFor(() => expect(yamlDoc).toContain("agents:"));
    expect(yamlDoc).not.toContain("systemPrompt");
    expect(agentFiles.get("kat/agent.yaml")).toContain("name: Kat");
    expect(agentFiles.get("kat/system.txt")).toBe("Hi");
    expect(readAgents().agents[0].systemPrompt).toBe("Hi");
  });

  it("round-trips the persona extra and drops its file when cleared", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    agentFiles.set("kat/system.txt", "Be brief.");
    agentFiles.set("kat/system-extra.txt", "Answer in verse.");
    await initUserData();
    expect(readAgents().agents[0].systemPrompt).toBe("Be brief.");
    expect(readAgents().agents[0].systemPromptExtra).toBe("Answer in verse.");
    const state = readAgents();
    writeAgents({
      ...state,
      agents: state.agents.map((a) =>
        a.id === "kat" ? { ...a, systemPromptExtra: undefined } : a,
      ),
    });
    await vi.waitFor(() =>
      expect(agentFiles.get("kat/system-extra.txt")).toBeUndefined(),
    );
    expect(agentFiles.get("kat/system.txt")).toBe("Be brief.");
  });

  it("removes an agent together with its sessions", async () => {
    writeAgents({
      ...readAgents(),
      agents: [...readAgents().agents, { id: "scholar", name: "Scholar" }],
    });
    await vi.waitFor(() =>
      expect(agentFiles.has("scholar/agent.yaml")).toBe(true),
    );
    putSession("scholar", "s9");
    await refreshSessionIndex();
    await initUserData();
    await removeAgent("scholar");
    expect(readAgents().agents.some((a) => a.id === "scholar")).toBe(false);
    expect(agentFiles.get("scholar/agent.yaml")).toBeUndefined();
    expect(readSessions("scholar")).toEqual([]);
  });
});

describe("font prefs", () => {
  it("fills missing and non-string font slots, keeping valid stacks", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    prefs:",
      "      fonts:",
      "        sans: '\"Fira Sans\", sans-serif'",
      "        mono: 42",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    await initUserData();
    expect(userDataLoadFailed()).toBe(false);
    const fonts = readPrefs().fonts;
    expect(fonts.sans).toBe('"Fira Sans", sans-serif');
    expect(fonts.mono).toBe(DEFAULT_PREFS.fonts.mono);
    expect(fonts.serif).toBe(DEFAULT_PREFS.fonts.serif);
    expect(fonts.latex).toBe(DEFAULT_PREFS.fonts.latex);
    expect(fonts.emoji).toBe("twemoji");
  });

  it("keeps an explicit system choice from the retired emoji slot", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    prefs:",
      "      fonts:",
      "        emoji:",
      "          mode: system",
      "          stack: '\"Apple Color Emoji\"'",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    await initUserData();
    expect(readPrefs().fonts.emoji).toBe("system");
  });

  it("seeds Twemoji for a retired custom-font emoji slot", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    prefs:",
      "      fonts:",
      "        emoji:",
      "          mode: font",
      "          stack: '\"Twemoji Mozilla\"'",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    await initUserData();
    expect(readPrefs().fonts.emoji).toBe("twemoji");
  });

  it("round-trips a fully valid fonts object through the YAML", async () => {
    const custom = {
      sans: "Inter, sans-serif",
      mono: "var(--font-mono)",
      serif: "Georgia, serif",
      latex: "Latin Modern Math, serif",
      emoji: "system" as const,
    };
    const baseline = saves().length;
    writePrefs({ ...readPrefs(), fonts: custom });
    await vi.waitFor(() => expect(saves()).toHaveLength(baseline + 1));
    await initUserData();
    expect(readPrefs().fonts).toEqual(custom);
  });
});

describe("shortcut prefs", () => {
  it("fills missing bindings and canonicalizes a hand-edited combo", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    prefs:",
      "      shortcuts:",
      "        openPreferences: shift+meta+k",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    await initUserData();
    expect(userDataLoadFailed()).toBe(false);
    expect(readPrefs().shortcuts.openPreferences).toEqual(["meta+shift+k"]);
  });

  it("falls back to the default for an unusable binding", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    prefs:",
      "      shortcuts:",
      "        openPreferences: k",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    await initUserData();
    expect(readPrefs().shortcuts.openPreferences).toEqual(
      DEFAULT_PREFS.shortcuts.openPreferences,
    );
  });

  it("round-trips a rebound shortcut through the YAML", async () => {
    const baseline = saves().length;
    writePrefs({
      ...readPrefs(),
      shortcuts: { ...readPrefs().shortcuts, openPreferences: ["ctrl+space"] },
    });
    await vi.waitFor(() => expect(saves()).toHaveLength(baseline + 1));
    expect(yamlDoc).toContain("- ctrl+space");
    await initUserData();
    expect(readPrefs().shortcuts.openPreferences).toEqual(["ctrl+space"]);
  });
});

describe("service prefs", () => {
  it("fills a missing Namer switch and drops a malformed model", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    prefs:",
      "      services:",
      "        namer:",
      "          auto: maybe",
      "          model: 42",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    await initUserData();
    expect(userDataLoadFailed()).toBe(false);
    expect(readPrefs().services.namer).toEqual({
      auto: DEFAULT_PREFS.services.namer.auto,
    });
  });

  it("round-trips the Namer model and switch through the YAML", async () => {
    const baseline = saves().length;
    writePrefs({
      ...readPrefs(),
      services: {
        ...readPrefs().services,
        namer: { auto: false, model: { value: "local/m", effort: "low" } },
      },
    });
    await vi.waitFor(() => expect(saves()).toHaveLength(baseline + 1));
    expect(yamlDoc).toContain("namer:");
    await initUserData();
    expect(readPrefs().services.namer).toEqual({
      auto: false,
      model: { value: "local/m", effort: "low" },
    });
  });

  it("seeds read-aloud off and repairs a hand-edited tts block", async () => {
    expect(readPrefs().services.tts).toEqual(DEFAULT_PREFS.services.tts);

    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    prefs:",
      "      services:",
      "        tts:",
      "          enabled: true",
      "          baseUrl: http://localhost:8880/v1",
      "          model: kokoro",
      "          voice: af_sky",
      "          voice2: ignored",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    await initUserData();
    expect(readPrefs().services.tts).toEqual({
      enabled: true,
      baseUrl: "http://localhost:8880/v1",
      model: "kokoro",
      voice: "af_sky",
      format: "wav",
    });
  });
});

describe("connect prefs", () => {
  it("defaults GitHub off and repairs a hand-edited switch", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    prefs:",
      "      connect:",
      "        github:",
      "          enabled: maybe",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    await initUserData();
    expect(userDataLoadFailed()).toBe(false);
    expect(readPrefs().connect.github).toEqual({ enabled: false });
  });

  it("normalizes hand-edited mail and gmail connect blocks safely", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    prefs:",
      "      connect:",
      "        mail:",
      '          enabled: "yes"',
      "          backend: smtp",
      "          server: 42",
      "        gmail:",
      "          enabled: true",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    await initUserData();
    expect(readPrefs().connect.mail).toEqual({ accounts: [] });
    expect(readPrefs().connect.gmail).toEqual({
      accounts: [{ id: "default", enabled: true }],
    });
  });

  it("migrates legacy connected mail and gmail into default accounts keeping canonical refs", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    prefs:",
      "      connect:",
      "        mail:",
      "          enabled: true",
      "          backend: imap",
      '          server: "imaps://imap.example.com:993"',
      '          username: "old@example.com"',
      "        gmail:",
      "          enabled: true",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    await initUserData();
    expect(readPrefs().connect.mail.accounts).toEqual([
      {
        id: "default",
        enabled: true,
        backend: "imap",
        server: "imaps://imap.example.com:993",
        username: "old@example.com",
      },
    ]);
    expect(readPrefs().connect.gmail.accounts).toEqual([
      { id: "default", enabled: true },
    ]);
    // "default" accounts resolve to the pre-existing legacy secret refs.
    expect(gmailAccountRefFor("default", "default")).toBe(
      "connect-default-gmail",
    );
    expect(mailAccountRefFor("default", "default")).toBe(
      "connect-default-mail",
    );
    expect(gmailAccountRefFor("default", "account-2")).toBe(
      "connect-default-gmail-account-2",
    );
  });

  it("cleans, dedupes and round-trips multi-account lists", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    prefs:",
      "      connect:",
      "        gmail:",
      "          accounts:",
      "            - id: default",
      "              enabled: true",
      '              email: "a@gmail.test"',
      '              name: "Personal"',
      "            - id: default",
      "              enabled: true",
      '            - id: "../evil"',
      "              enabled: true",
      "            - id: account-2",
      "              enabled: false",
      '              keyRef: "connect-default-gmail-account-2"',
      "            - id: account-3",
      "              enabled: true",
      '              keyRef: "bad key ref with spaces!"',
      "    agents: [kat]",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    await initUserData();
    expect(readPrefs().connect.gmail.accounts).toEqual([
      {
        id: "default",
        enabled: true,
        email: "a@gmail.test",
        name: "Personal",
      },
      {
        id: "account-2",
        enabled: false,
        keyRef: "connect-default-gmail-account-2",
      },
      { id: "account-3", enabled: true },
    ]);

    const profile = readUserData().profiles[0];
    const other = structuredClone(profile);
    other.id = "other";
    other.prefs.connect.gmail.accounts = [
      { id: "default", enabled: true, keyRef: "connect-default-gmail-shared" },
    ];
    const keys = profileKeysToDelete(profile, [other]);
    // The other Profile still references this keyRef, so it is never deleted.
    expect(keys).not.toContain("connect-default-gmail-shared");
    expect(keys).toContain("connect-default-gmail");
    expect(keys).toContain("connect-default-gmail-account-2");
  });

  it("round-trips the GitHub connector flag through the YAML", async () => {
    const baseline = saves().length;
    writePrefs({
      ...readPrefs(),
      connect: { ...readPrefs().connect, github: { enabled: true } },
    });
    await vi.waitFor(() => expect(saves()).toHaveLength(baseline + 1));
    expect(yamlDoc).toContain("connect:");
    await initUserData();
    expect(readPrefs().connect.github).toEqual({ enabled: true });
  });
});

describe("provider entries", () => {
  const provider: Provider = {
    id: "deepseek",
    name: "DeepSeek",
    format: "openai-compatible",
    baseUrl: "https://api.deepseek.com/v1",
    keyRef: "provider:deepseek",
    enabled: true,
    models: [
      { id: "deepseek-chat", enabled: true },
      { id: "deepseek-reasoner", enabled: false },
    ],
  };

  it("round-trips providers through the YAML and emits", async () => {
    expect(readProviders().filter((p) => p.format !== "demo")).toEqual([]);
    const baseline = saves().length;
    let emitted = 0;
    const unsubscribe = subscribeUserData(() => emitted++);
    writeProviders([provider]);
    await vi.waitFor(() => expect(saves()).toHaveLength(baseline + 1));
    expect(emitted).toBeGreaterThan(0);
    expect(readProviders().filter((p) => p.format !== "demo")).toEqual([
      provider,
    ]);
    expect(yamlDoc).toContain("deepseek-reasoner");
    // A reload from the written document keeps every field.
    await initUserData();
    expect(readProviders().filter((p) => p.format !== "demo")).toEqual([
      provider,
    ]);
    unsubscribe();
  });

  it("fills the slot for files written before providers existed", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    await initUserData();
    expect(userDataLoadFailed()).toBe(false);
    expect(readProviders().filter((p) => p.format !== "demo")).toEqual([]);
  });

  it("repairs unknown dialects and flags, drops non-string fields", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "    providers:",
      "      - id: custom",
      "        name: Custom",
      "        format: banana",
      "        enabled: yes-please",
      "        baseUrl: 42",
      "        keyRef: [not, a, string]",
      "        models:",
      "          - id: m1",
      "            enabled: maybe",
      "activeProfileId: default",
    ].join("\n");
    await initUserData();
    expect(userDataLoadFailed()).toBe(false);
    const repaired = readProviders().find((p) => p.id === "custom");
    expect(repaired?.format).toBe("openai-compatible");
    expect(repaired?.enabled).toBe(true);
    expect(repaired?.baseUrl).toBeUndefined();
    expect(repaired?.keyRef).toBeUndefined();
    expect(repaired?.models).toEqual([{ id: "m1", enabled: true }]);
  });

  it("flags duplicate provider ids and malformed model entries", async () => {
    const broken = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "    providers:",
      "      - id: dup",
      "        name: One",
      "        models: []",
      "      - id: dup",
      "        name: Two",
      "        models: []",
      "activeProfileId: default",
    ].join("\n");
    yamlDoc = broken;
    await initUserData();
    expect(userDataLoadFailed()).toBe(true);

    yamlDoc = broken.replace(
      /    providers:[\s\S]*?activeProfileId/,
      [
        "    providers:",
        "      - id: ok",
        "        name: Ok",
        "        models:",
        '          - id: ""',
        "activeProfileId",
      ].join("\n"),
    );
    await initUserData();
    expect(userDataLoadFailed()).toBe(true);
  });
});

describe("dev mode", () => {
  it("round-trips dev mode through prefs", async () => {
    expect(readPrefs().devMode).toBe(DEFAULT_PREFS.devMode);
    writePrefs({ ...readPrefs(), devMode: false });
    await vi.waitFor(() => expect(yamlDoc).toContain("devMode: false"));
    await initUserData();
    expect(readPrefs().devMode).toBe(false);

    writePrefs({ ...readPrefs(), devMode: true });
    await vi.waitFor(() => expect(yamlDoc).toContain("devMode: true"));
    await initUserData();
    expect(readPrefs().devMode).toBe(true);
  });

  it("repairs a non-boolean dev mode to the default", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    prefs:",
      "      devMode: yes-please",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    await initUserData();
    expect(readPrefs().devMode).toBe(DEFAULT_PREFS.devMode);
  });

  it("round-trips sidebarWidth through YAML and clamps stored bounds", async () => {
    expect(readPrefs().sidebarWidth).toBe(DEFAULT_PREFS.sidebarWidth);
    writePrefs({ ...readPrefs(), sidebarWidth: 420 });
    await vi.waitFor(() => expect(yamlDoc).toContain("sidebarWidth: 420"));
    await initUserData();
    expect(readPrefs().sidebarWidth).toBe(420);

    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    prefs:",
      "      sidebarWidth: 5000",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    await initUserData();
    expect(readPrefs().sidebarWidth).toBe(480);

    yamlDoc = yamlDoc.replace("sidebarWidth: 5000", "sidebarWidth: 40");
    await initUserData();
    expect(readPrefs().sidebarWidth).toBe(256);
  });

  it("shows the demo only in dev mode and never stores it", async () => {
    expect(readProviders().some((p) => p.format === "demo")).toBe(true);

    writePrefs({ ...readPrefs(), devMode: false });
    expect(readProviders().some((p) => p.format === "demo")).toBe(false);

    writePrefs({ ...readPrefs(), devMode: true });
    expect(readProviders().find((p) => p.format === "demo")).toEqual(
      DEMO_PROVIDER,
    );

    const configured: Provider = {
      id: "configured",
      name: "Configured",
      format: "openai-compatible",
      enabled: true,
      models: [{ id: "m", enabled: true }],
    };
    writeProviders([DEMO_PROVIDER, configured]);
    expect(readUserData().profiles[0].providers).toEqual([configured]);
    await vi.waitFor(() => expect(yamlDoc).not.toContain("format: demo"));
  });
});

describe("agent last-used model", () => {
  it("remembers the last run model and skips unchanged writes", async () => {
    rememberAgentModel("kat", { value: "openai/gpt-5.4" });
    await vi.waitFor(() =>
      expect(agentFiles.get("kat/agent.yaml")).toContain("lastModel"),
    );
    expect(readAgents().agents.find((a) => a.id === "kat")?.lastModel).toEqual({
      value: "openai/gpt-5.4",
    });

    // Same choice again: no document churn.
    const baseline = saves().length;
    rememberAgentModel("kat", { value: "openai/gpt-5.4" });
    await tick();
    expect(saves()).toHaveLength(baseline);

    rememberAgentModel("kat", {
      value: "anthropic/claude-opus-5",
      effort: "high",
    });
    await vi.waitFor(() => expect(saves()).toHaveLength(baseline + 1));
    expect(readAgents().agents.find((a) => a.id === "kat")?.lastModel).toEqual({
      value: "anthropic/claude-opus-5",
      effort: "high",
    });
  });

  it("ignores an unknown agent", async () => {
    const baseline = saves().length;
    rememberAgentModel("nope", { value: "openai/gpt-5.4" });
    await tick();
    expect(saves()).toHaveLength(baseline);
  });
});

describe("agent persona", () => {
  it("drops a non-string system prompt on read", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    agents:",
      "      - id: kat",
      "        name: Kat",
      "        systemPrompt: 42",
      "        systemPromptExtra: 42",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    await initUserData();
    expect(userDataLoadFailed()).toBe(false);
    expect(readAgents().agents[0].systemPrompt).toBeUndefined();
    expect(readAgents().agents[0].systemPromptExtra).toBeUndefined();
  });
});

describe("agent id rename", () => {
  beforeEach(() => {
    putSession("kat", "s1");
  });

  it("moves the folder, session ownership and the active id together", async () => {
    await initUserData();
    await renameAgentId("kat", "kat-2");
    expect(readAgents().activeAgentId).toBe("kat-2");
    expect(readAgents().agents.some((a) => a.id === "kat")).toBe(false);
    expect(readSessions("kat-2").map((s) => s.id)).toEqual(["s1"]);
    expect(readSessions("kat")).toEqual([]);
    expect(agentFiles.get("kat-2/agent.yaml")).toContain("name: Kat");
    expect(agentFiles.get("kat/agent.yaml")).toBeUndefined();
    expect(sessionFiles.get("kat-2/s1/session.json")).toContain("kat-2");
  });

  it("refuses an id another agent already holds", async () => {
    writeAgents({
      ...readAgents(),
      agents: [...readAgents().agents, { id: "scholar", name: "Scholar" }],
    });
    await vi.waitFor(() =>
      expect(agentFiles.has("scholar/agent.yaml")).toBe(true),
    );
    await initUserData();
    await expect(renameAgentId("kat", "scholar")).rejects.toThrow("taken");
    expect(readAgents().activeAgentId).toBe("kat");
  });
});

describe("model memory", () => {
  beforeEach(() => {
    putSession("kat", "s1");
  });

  it("remembers the model on an existing session and materializes new ones", async () => {
    await initUserData();
    await rememberSessionModel("s1", {
      value: "demo/showcase",
      effort: "high",
    });
    expect(readSessionMeta("s1")?.model).toEqual({
      value: "demo/showcase",
      effort: "high",
    });
    expect(sessionFiles.get("kat/s1/session.json")).toContain("demo/showcase");

    await rememberSessionModel("s2", { value: "deepseek/deepseek-v4-pro" });
    const created = readSessionMeta("s2");
    expect(created?.agentId).toBe("kat");
    expect(created?.model?.value).toBe("deepseek/deepseek-v4-pro");
    expect(sessionFiles.get("kat/s2/session.json")).toContain(
      "deepseek-v4-pro",
    );
  });

  it("drops a malformed agent default model on read", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    agents: [kat]",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    agentFiles.set("kat/agent.yaml", "name: Kat\ndefaultModel: 42\n");
    await initUserData();
    expect(userDataLoadFailed()).toBe(false);
    expect(readAgents().agents[0].defaultModel).toBeUndefined();
  });
});

describe("legacy session folders", () => {
  it("moves a flat session under the agent its sidecar names", async () => {
    legacyFiles.set("s1/session.json", meta("s1"));
    legacyFiles.set("s1/messages.jsonl", "");
    await initUserData();
    expect(legacyFiles.size).toBe(0);
    expect(sessionFiles.get("kat/s1/session.json")).toContain('"id":"s1"');
    expect(readSessions("kat").map((s) => s.id)).toEqual(["s1"]);
  });

  it("leaves a session whose agent no longer exists for the user", async () => {
    legacyFiles.set("s1/session.json", meta("s1", "ghost"));
    await initUserData();
    expect(legacyFiles.has("s1/session.json")).toBe(true);
    expect(readSessions("ghost")).toEqual([]);
  });
});

describe("provider keys", () => {
  it("round-trips through the keychain, never through the document", async () => {
    const reference = providerKeyRef("deepseek");
    expect(reference).toBe("provider-default-deepseek");
    expect(await hasProviderKey(reference)).toBe(false);

    await setProviderKey(reference, "sk-test-secret");
    expect(await hasProviderKey(reference)).toBe(true);
    expect(await getProviderKey(reference)).toBe("sk-test-secret");

    // The reference may ride in the YAML; the secret itself may not.
    writeProviders([
      {
        id: "deepseek",
        name: "DeepSeek",
        format: "openai-compatible",
        keyRef: reference,
        enabled: true,
        models: [],
      },
    ]);
    await vi.waitFor(() => expect(yamlDoc).toContain(reference));
    expect(yamlDoc).not.toContain("sk-test-secret");

    await removeProviderKey(reference);
    expect(await hasProviderKey(reference)).toBe(false);
    expect(await getProviderKey(reference)).toBeNull();
  });
});

describe("transcript log", () => {
  beforeEach(() => {
    putSession("kat", "s1");
  });

  it("replays appends, updates and head markers, skipping a torn tail", async () => {
    sessionFiles.set(
      "kat/s1/messages.jsonl",
      [
        JSON.stringify({ op: "append", item: repo("a").messages[0] }),
        JSON.stringify({ op: "append", item: repo("b").messages[0] }),
        JSON.stringify({ op: "update", item: repo("c").messages[0] }),
        JSON.stringify({ op: "head", id: "m1" }),
        '{"op": "append", "ite',
      ].join("\n"),
    );
    await initUserData();
    const stored = await readSessionMessages("s1");
    expect(stored?.messages).toHaveLength(1);
    expect(stored?.messages[0].message.content).toEqual([
      { type: "text", text: "c" },
    ]);
    expect(stored?.headId).toBe("m1");
  });

  it("replays deletes, keeping relinked descendants", async () => {
    const item = (id: string, parentId: string | null) => ({
      message: {
        id,
        role: "user",
        content: [{ type: "text", text: id }],
      },
      parentId,
    });
    sessionFiles.set(
      "kat/s1/messages.jsonl",
      [
        JSON.stringify({ op: "append", item: item("a", null) }),
        JSON.stringify({ op: "append", item: item("b", "a") }),
        JSON.stringify({ op: "append", item: item("c", "b") }),
        JSON.stringify({ op: "update", item: item("c", "a") }),
        JSON.stringify({ op: "delete", id: "b" }),
      ].join("\n"),
    );
    await initUserData();
    const stored = await readSessionMessages("s1");
    expect(stored?.messages.map((entry) => entry.message.id)).toEqual([
      "a",
      "c",
    ]);
    expect(stored?.messages[1].parentId).toBe("a");
  });

  it("writes a delete event when a message leaves the repository", async () => {
    await initUserData();
    const chain = (keepMiddle: boolean): SessionRepository => ({
      messages: [
        {
          message: { id: "a", role: "user", content: [] },
          parentId: null,
        },
        ...(keepMiddle
          ? [
              {
                message: { id: "b", role: "assistant", content: [] },
                parentId: "a",
              },
            ]
          : []),
        {
          message: { id: "c", role: "user", content: [] },
          parentId: keepMiddle ? "b" : "a",
        },
      ],
    });
    await writeSessionMessages("s1", chain(true));
    await writeSessionMessages("s1", chain(false));
    expect(sessionFiles.get("kat/s1/messages.jsonl")).toContain(
      JSON.stringify({ op: "delete", id: "b" }),
    );

    await initUserData();
    const stored = await readSessionMessages("s1");
    expect(stored?.messages.map((entry) => entry.message.id)).toEqual([
      "a",
      "c",
    ]);
    expect(stored?.messages[1].parentId).toBe("a");
  });

  it("normalizes a legacy compacted checkpoint on read", async () => {
    sessionFiles.set(
      "kat/s1/messages.jsonl",
      JSON.stringify({
        op: "append",
        item: {
          message: {
            id: "m1",
            role: "user",
            content: [
              {
                type: "text",
                text: "Earlier conversation summary (compacted):\n\nthe summary",
              },
            ],
            metadata: { custom: { compacted: true } },
          },
          parentId: null,
        },
      }),
    );
    await initUserData();
    const stored = await readSessionMessages("s1");
    const message = stored?.messages[0].message as {
      content: unknown;
      metadata: { custom: Record<string, unknown> };
    };

    expect(message.content).toEqual([{ type: "text", text: "the summary" }]);
    expect(message.metadata.custom.summary).toBe("the summary");
  });

  it("reloads disk when compaction CAS loses to another window's append", async () => {
    const itemWithId = (
      id: string,
      text: string,
      parentId: string | null = null,
    ) => ({
      message: { id, role: "user", content: [{ type: "text", text }] },
      parentId,
    });
    const bloated = [
      JSON.stringify({ op: "append", item: itemWithId("m1", "v0") }),
    ];
    for (let i = 1; i <= 40; i++)
      bloated.push(
        JSON.stringify({ op: "update", item: itemWithId("m1", `v${i}`) }),
      );
    sessionFiles.set("kat/s1/messages.jsonl", `${bloated.join("\n")}\n`);
    await initUserData();

    let releaseCas!: () => void;
    const casGate = new Promise<void>((resolve) => {
      releaseCas = resolve;
    });
    let markCasStarted!: () => void;
    const casReached = new Promise<void>((resolve) => {
      markCasStarted = resolve;
    });
    mockInvoke.mockImplementation(async (cmd, args) => {
      if (cmd === "replace_session_file_if_unchanged") {
        markCasStarted();
        await casGate;
      }
      return mockBackend(cmd, args);
    });

    const reading = readSessionMessages("s1");
    await casReached;
    // Another window appends a new message while CAS is in flight.
    const external = itemWithId("m2", "from-other-window", "m1");
    sessionFiles.set(
      "kat/s1/messages.jsonl",
      `${sessionFiles.get("kat/s1/messages.jsonl")!}${JSON.stringify({ op: "append", item: external })}\n`,
    );
    releaseCas();
    const loaded = await reading;
    expect(loaded?.messages.map((entry) => entry.message.id)).toEqual([
      "m1",
      "m2",
    ]);

    // A later local write diffs against the reloaded baseline: no duplicate
    // append of the other window's message and nothing dropped.
    await writeSessionMessages("s1", {
      ...loaded!,
      messages: [...loaded!.messages, itemWithId("m3", "local-next", "m2")],
    });
    invalidateSessionLogCache("s1");
    const reread = await readSessionMessages("s1", { compact: false });
    expect(reread?.messages.map((entry) => entry.message.id)).toEqual([
      "m1",
      "m2",
      "m3",
    ]);
    const lines = sessionFiles
      .get("kat/s1/messages.jsonl")!
      .split("\n")
      .filter(Boolean);
    const appendedIds = lines
      .map(
        (line) =>
          JSON.parse(line) as {
            op?: string;
            item?: { message?: { id?: string } };
          },
      )
      .filter((entry) => entry.op === "append")
      .map((entry) => entry.item?.message?.id);
    expect(appendedIds.filter((id) => id === "m2")).toHaveLength(1);
  });

  it("does not overwrite or compact a local write that landed during load", async () => {
    const itemWithId = (text: string) => ({
      message: { id: "m1", role: "user", content: [{ type: "text", text }] },
      parentId: null,
    });
    const bloated = [
      JSON.stringify({ op: "append", item: itemWithId("seed") }),
    ];
    for (let i = 0; i < 40; i++)
      bloated.push(JSON.stringify({ op: "update", item: itemWithId(`u${i}`) }));
    sessionFiles.set("kat/s1/messages.jsonl", `${bloated.join("\n")}\n`);
    await initUserData();

    let releaseLoad!: () => void;
    const loadGate = new Promise<void>((resolve) => {
      releaseLoad = resolve;
    });
    let markLoadStarted!: () => void;
    const loadReached = new Promise<void>((resolve) => {
      markLoadStarted = resolve;
    });
    let heldFirstLoad = false;
    mockInvoke.mockImplementation(async (cmd, args) => {
      if (
        cmd === "load_session_file" &&
        (args as { name?: string } | undefined)?.name === "messages.jsonl" &&
        !heldFirstLoad
      ) {
        heldFirstLoad = true;
        markLoadStarted();
        await loadGate;
      }
      return mockBackend(cmd, args);
    });

    const reading = readSessionMessages("s1");
    await loadReached;
    const localRepo: SessionRepository = {
      headId: "m1",
      messages: [itemWithId("local-wins")],
    };
    const localWrite = writeSessionMessages("s1", localRepo);
    releaseLoad();
    await localWrite;
    const result = await reading;
    expect(result?.messages[0]?.message.content).toEqual([
      { type: "text", text: "local-wins" },
    ]);
    expect(
      calls.some((c) => c.cmd === "replace_session_file_if_unchanged"),
    ).toBe(false);
    expect(
      sessionFiles.get("kat/s1/messages.jsonl")?.split("\n").filter(Boolean),
    ).toHaveLength(41);
  });

  it("flushes settled appends now and coalesces streaming updates", async () => {
    vi.useFakeTimers();
    try {
      await initUserData();
      await writeSessionMessages("s1", repo("a"));
      expect(appends()).toHaveLength(1);
      for (let i = 0; i < 10; i++) {
        await writeSessionMessages("s1", repo(`stream-${i}`));
        await vi.advanceTimersByTimeAsync(30);
      }
      expect(appends()).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(500);
      expect(appends()).toHaveLength(2);
      expect(appends()[1].args.contents).toContain('"update"');
      expect(appends()[1].args.contents).toContain("stream-9");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the disk baseline on failure, rejects settled writes and retries", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await initUserData();
      appendFailures = 1;
      await expect(writeSessionMessages("s1", repo("a"))).rejects.toThrow("s1");
      expect(userDataSaveFailed()).toBe(true);
      expect(sessionFiles.get("kat/s1/messages.jsonl")).toBeUndefined();
      await writeSessionMessages("s1", repo("a"));
      expect(appends()).toHaveLength(2);
      expect(userDataSaveFailed()).toBe(false);
      expect(sessionFiles.get("kat/s1/messages.jsonl")).toContain('"append"');
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("replays a new append after a delete as a re-add and ignores late updates", async () => {
    const item = (id: string, text: string) => ({
      message: { id, role: "user", content: [{ type: "text", text }] },
      parentId: id === "m2" ? "m1" : null,
    });
    sessionFiles.set(
      "kat/s1/messages.jsonl",
      [
        JSON.stringify({ op: "append", item: item("m1", "one") }),
        JSON.stringify({ op: "append", item: item("m2", "two") }),
        JSON.stringify({ op: "head", id: "m2" }),
        JSON.stringify({ op: "delete", id: "m2" }),
        JSON.stringify({ op: "update", item: item("m2", "late-update") }),
        JSON.stringify({ op: "append", item: item("m2", "restored") }),
      ].join("\n"),
    );
    await initUserData();
    const stored = await readSessionMessages("s1", { compact: false });
    expect(stored?.messages.map((entry) => entry.message.id)).toEqual([
      "m1",
      "m2",
    ]);
    expect(stored?.messages[1]?.message.content).toEqual([
      { type: "text", text: "restored" },
    ]);
    expect(stored?.headId).toBe("m2");
  });

  it("compacts a log bloated by superseded updates on load", async () => {
    const lines = [
      JSON.stringify({ op: "append", item: repo("a").messages[0] }),
    ];
    for (let i = 0; i < 60; i++)
      lines.push(
        JSON.stringify({ op: "update", item: repo(`grow-${i}`).messages[0] }),
      );
    sessionFiles.set("kat/s1/messages.jsonl", lines.join("\n"));
    await initUserData();
    await readSessionMessages("s1");
    const compacted = sessionFiles.get("kat/s1/messages.jsonl") ?? "";
    const kept = compacted.split("\n").filter((line) => line.trim());
    expect(kept).toHaveLength(2); // one append + one head marker
    expect(kept[0]).toContain('"append"');
    expect(kept[0]).toContain("grow-59");
  });

  it("keeps the File handle out of the transcript in both directions", async () => {
    const storedAttachment = {
      id: "a1",
      type: "image",
      name: "cat.png",
      contentType: "image/png",
      status: { type: "complete" },
      content: [{ type: "image", image: "data:image/png;base64,eA==" }],
    };
    const withFile = (file: unknown): SessionRepository => ({
      messages: [
        {
          message: {
            id: "m1",
            role: "user",
            content: [{ type: "text", text: "hi" }],
            attachments: [{ ...storedAttachment, file }],
          },
          parentId: null,
        },
      ],
    });

    await writeSessionMessages("s1", withFile({ name: "cat.png" }));
    expect(sessionFiles.get("kat/s1/messages.jsonl")).not.toContain('"file"');

    // A transcript written before the fix holds `{}` where the File was; a
    // truthy non-Blob there is what made the preview call createObjectURL.
    sessionFiles.set(
      "kat/s1/messages.jsonl",
      JSON.stringify({ op: "append", item: withFile({}).messages[0] }),
    );
    await initUserData();
    const restored = await readSessionMessages("s1");
    expect(
      (
        restored?.messages[0]?.message as
          { attachments?: unknown[] } | undefined
      )?.attachments,
    ).toEqual([storedAttachment]);
  });
});

const repo = (text: string): SessionRepository => ({
  messages: [
    {
      message: { id: "m1", role: "user", content: [{ type: "text", text }] },
      parentId: null,
    },
  ],
});

type ExportedSession = {
  id: string;
  messages?: SessionRepository;
  formatted?: Record<string, unknown>;
};

const exportedSessions = (
  yamlText: string,
  agentId = "kat",
): ExportedSession[] => {
  const doc = parse(yamlText) as {
    profiles: {
      agents: ({ id: string; sessions?: ExportedSession[] } | string)[];
    }[];
  };
  const agent = doc.profiles[0].agents.find(
    (a) => typeof a !== "string" && a.id === agentId,
  );
  return typeof agent === "object" ? (agent.sessions ?? []) : [];
};

const expectFolderLayoutYaml = () => {
  const doc = parse(yamlDoc!) as { profiles: { agents: unknown[] }[] };
  expect(doc.profiles[0].agents.every((a) => typeof a === "string")).toBe(true);
};

const seedRichSessions = async () => {
  putSession(
    "kat",
    "s1",
    JSON.stringify({
      id: "s1",
      agentId: "kat",
      title: "First chat",
      createdAt: 11,
      updatedAt: 30,
    }),
  );
  putSession(
    "kat",
    "s2",
    JSON.stringify({
      id: "s2",
      agentId: "kat",
      title: "Second chat",
      createdAt: 12,
      updatedAt: 20,
    }),
  );
  const items = ["a1", "a2", "b2"].map((id, index) => ({
    message: {
      id,
      role: index === 1 || index === 2 ? "assistant" : "user",
      content: [{ type: "text", text: `text-${id}` }],
    },
    parentId: index === 0 ? null : "a1",
  }));
  sessionFiles.set(
    "kat/s1/messages.jsonl",
    [
      ...items.map((item) => JSON.stringify({ op: "append", item })),
      JSON.stringify({ op: "head", id: "a2" }),
      "",
    ].join("\n"),
  );
  sessionFiles.set(
    "kat/s1/formatted.json",
    JSON.stringify({ a1: { text: "text-a1", html: "<p>text-a1</p>" } }),
  );
  sessionFiles.set(
    "kat/s2/messages.jsonl",
    `${JSON.stringify({ op: "append", item: repo("second").messages[0] })}\n`,
  );
  sessionFiles.set(
    "kat/s2/formatted.json",
    JSON.stringify({ m1: { text: "second" } }),
  );
  await initUserData();
  return {
    s1Messages: await readSessionMessages("s1"),
    s1Formatted: await readSessionFormatted("s1"),
    s2Messages: await readSessionMessages("s2"),
    s2Formatted: await readSessionFormatted("s2"),
  };
};

describe("backup export and restore", () => {
  it("exports all sessions and transcripts from Preferences without preloading the session index", async () => {
    const expected = await seedRichSessions();
    // A fresh module graph is a real Preferences window: nothing has ever
    // populated the module-level session index or its loaded flag in it.
    vi.resetModules();
    const freshCore = await import("@tauri-apps/api/core");
    vi.mocked(freshCore.invoke).mockImplementation(mockBackend);
    const prefsStore = await import("./user-data");

    calls.length = 0;
    await prefsStore.initUserData({ sessions: false });
    expect(calls.some((c) => c.cmd === "list_sessions")).toBe(false);
    expect(prefsStore.readSessions("kat")).toEqual([]);
    expect(prefsStore.readSessionMeta("s1")).toBeUndefined();

    const exported = await prefsStore.exportUserData();
    const sessions = exportedSessions(exported);
    expect(sessions.map((s) => s.id).sort()).toEqual(["s1", "s2"]);
    const s1 = sessions.find((s) => s.id === "s1");
    expect(s1?.messages).toEqual(expected.s1Messages);
    expect(s1?.formatted).toEqual(expected.s1Formatted);
  });

  it("round-trips an exported backup into a clean data directory", async () => {
    const expected = await seedRichSessions();
    const backup = await exportUserData();
    keychain.set("provider-default-keep", "secret-stays-in-keychain");

    sessionFiles.clear();
    agentFiles.clear();
    yamlDoc = backup;

    await initUserData();

    expect(
      readSessions("kat")
        .map((s) => s.id)
        .sort(),
    ).toEqual(["s1", "s2"]);
    expect(JSON.parse(sessionFiles.get("kat/s1/session.json")!)).toMatchObject({
      id: "s1",
      agentId: "kat",
      title: "First chat",
      createdAt: 11,
    });
    expect(await readSessionMessages("s1")).toEqual(expected.s1Messages);
    expect(await readSessionMessages("s2")).toEqual(expected.s2Messages);
    expect(await readSessionFormatted("s1")).toEqual(expected.s1Formatted);
    expect(await readSessionFormatted("s2")).toEqual(expected.s2Formatted);
    expect(keychain.get("provider-default-keep")).toBe(
      "secret-stays-in-keychain",
    );
    await vi.waitFor(expectFolderLayoutYaml);
  });

  it("does not overwrite an already materialized session folder on restore", async () => {
    await seedRichSessions();
    const backup = await exportUserData();
    const diskTranscript = sessionFiles.get("kat/s1/messages.jsonl")!;
    const diskSidecar = sessionFiles.get("kat/s1/session.json")!;

    yamlDoc = backup;
    await initUserData();

    expect(sessionFiles.get("kat/s1/messages.jsonl")).toBe(diskTranscript);
    expect(sessionFiles.get("kat/s1/session.json")).toBe(diskSidecar);
  });

  it("migrates inline backup sessions on reloadUserData", async () => {
    const expected = await seedRichSessions();
    const backup = await exportUserData();
    sessionFiles.clear();
    agentFiles.clear();
    yamlDoc = backup;

    await reloadUserData();

    expect(
      readSessions("kat")
        .map((s) => s.id)
        .sort(),
    ).toEqual(["s1", "s2"]);
    expect(sessionFiles.get("kat/s1/session.json")).toContain('"id":"s1"');
    expect(await readSessionMessages("s1")).toEqual(expected.s1Messages);
    expect(await readSessionFormatted("s1")).toEqual(expected.s1Formatted);
    await vi.waitFor(expectFolderLayoutYaml);
  });

  it("rejects init and reload when session files fail to write, leaving YAML untouched", async () => {
    await seedRichSessions();
    const backup = await exportUserData();
    await new Promise((resolve) => setTimeout(resolve, 20));
    yamlDoc = backup;
    sessionFiles.clear();
    const baselineSaves = saves().length;

    saveSessionFailures = 50;
    try {
      await expect(initUserData()).rejects.toThrow("disk full");
      await tick();
      expect(saves()).toHaveLength(baselineSaves);
      expect(yamlDoc).toBe(backup);

      await expect(reloadUserData()).rejects.toThrow("disk full");
      await tick();
      expect(saves()).toHaveLength(baselineSaves);
      expect(yamlDoc).toBe(backup);
    } finally {
      saveSessionFailures = 0;
    }
  });

  it("rejects export when a pending session append fails to flush", async () => {
    putSession("kat", "s1");
    await initUserData();
    await writeSessionMessages("s1", repo("original"));
    await writeSessionMessages("s1", repo("unsaved-update"));
    expect(sessionFiles.get("kat/s1/messages.jsonl")).not.toContain(
      "unsaved-update",
    );

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      appendFailures = 1;
      await expect(exportUserData()).rejects.toThrow(/flush session messages/);
      expect(sessionFiles.get("kat/s1/messages.jsonl")).not.toContain(
        "unsaved-update",
      );
    } finally {
      appendFailures = 0;
      errorSpy.mockRestore();
    }
  });

  it("flushes pending streaming writes on export without compacting transcript files", async () => {
    putSession("kat", "s1");
    putSession("kat", "s2");
    const bloatedLines = [
      JSON.stringify({ op: "append", item: repo("seed").messages[0] }),
    ];
    for (let i = 0; i < 60; i++)
      bloatedLines.push(
        JSON.stringify({ op: "update", item: repo(`grow-${i}`).messages[0] }),
      );
    sessionFiles.set("kat/s1/messages.jsonl", `${bloatedLines.join("\n")}\n`);
    await initUserData();

    await writeSessionMessages("s2", repo("committed"));
    await writeSessionMessages("s2", repo("pending-stream"));

    const bloatedBefore = sessionFiles.get("kat/s1/messages.jsonl");
    const compactionWrites = () =>
      calls.filter(
        (c) =>
          c.cmd === "save_session_file" && c.args.name === "messages.jsonl",
      ).length;
    const writesBefore = compactionWrites();

    const exported = await exportUserData();

    expect(sessionFiles.get("kat/s1/messages.jsonl")).toBe(bloatedBefore);
    expect(compactionWrites()).toBe(writesBefore);
    expect(sessionFiles.get("kat/s2/messages.jsonl")).toContain(
      "pending-stream",
    );

    const sessions = exportedSessions(exported);
    const textOf = (s: ExportedSession | undefined) => {
      const parts = s?.messages?.messages[0]?.message.content as
        { text: string }[] | undefined;
      return parts?.[0]?.text;
    };
    expect(
      sessions.find((s) => s.id === "s1")?.messages?.messages,
    ).toHaveLength(1);
    expect(textOf(sessions.find((s) => s.id === "s1"))).toBe("grow-59");
    expect(textOf(sessions.find((s) => s.id === "s2"))).toBe("pending-stream");
  });
});

describe("session sidecars, removal and index scan", () => {
  it("rejects a failed writeSessionMeta without keeping unsaved meta in the map", async () => {
    putSession("kat", "s1");
    await initUserData();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    saveSessionFailures = 1;
    try {
      await expect(
        writeSessionMeta({
          id: "s1",
          agentId: "kat",
          title: "Unsaved",
          createdAt: 1,
        }),
      ).rejects.toThrow("disk full");
    } finally {
      saveSessionFailures = 0;
      errorSpy.mockRestore();
    }
    expect(readSessionMeta("s1")?.title).toBe("T");
    expect(JSON.parse(sessionFiles.get("kat/s1/session.json")!).title).toBe(
      "T",
    );
    expect(userDataSaveFailed()).toBe(true);
  });

  it("does not report a landed transcript append as failed when updatedAt save fails", async () => {
    putSession("kat", "s1");
    await initUserData();
    const item = (id: string, text: string, parentId: string | null) => ({
      message: { id, role: "user", content: [{ type: "text", text }] },
      parentId,
    });
    await writeSessionMessages("s1", {
      headId: "m1",
      messages: [item("m1", "first", null)],
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    saveSessionFailures = 1;
    try {
      await expect(
        writeSessionMessages("s1", {
          headId: "m2",
          messages: [item("m1", "first", null), item("m2", "second", "m1")],
        }),
      ).resolves.toBeUndefined();
    } finally {
      saveSessionFailures = 0;
      errorSpy.mockRestore();
    }
    expect(userDataSaveFailed()).toBe(true);
    expect(sessionFiles.get("kat/s1/messages.jsonl")).toContain("second");
    expect(appends()).toHaveLength(2);
  });

  it("restores the index entry and rejects when native removeSession fails", async () => {
    putSession("kat", "s1");
    await initUserData();
    removeSessionFailures = 1;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(removeSession("s1")).rejects.toThrow("permission denied");
    } finally {
      removeSessionFailures = 0;
      errorSpy.mockRestore();
    }
    expect(readSessionMeta("s1")?.id).toBe("s1");
    expect(sessionFiles.has("kat/s1/session.json")).toBe(true);
    expect(userDataSaveFailed()).toBe(true);
  });

  it("tombstones a deleted session against late writes while others keep writing", async () => {
    putSession("kat", "s1");
    putSession("kat", "s2");
    await initUserData();
    await writeSessionMessages("s1", repo("before-delete"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await removeSession("s1");
      expect(readSessionMeta("s1")).toBeUndefined();
      expect(
        [...sessionFiles.keys()].some((k) => k.startsWith("kat/s1/")),
      ).toBe(false);

      await expect(
        writeSessionMessages("s1", repo("late-append")),
      ).rejects.toThrow("s1");
      await expect(
        writeSessionMeta({
          id: "s1",
          agentId: "kat",
          title: "late-meta",
          createdAt: 2,
        }),
      ).rejects.toThrow("session was deleted");
      expect(
        [...sessionFiles.keys()].some((k) => k.startsWith("kat/s1/")),
      ).toBe(false);

      await writeSessionMessages("s2", repo("still-alive"));
      expect(sessionFiles.get("kat/s2/messages.jsonl")).toContain(
        "still-alive",
      );
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("keeps the old session map readable mid-scan and skips broken folders", async () => {
    putSession(
      "kat",
      "s1",
      JSON.stringify({
        id: "s1",
        agentId: "kat",
        title: "Old one",
        createdAt: 1,
      }),
    );
    putSession(
      "kat",
      "s2",
      JSON.stringify({
        id: "s2",
        agentId: "kat",
        title: "Old two",
        createdAt: 2,
      }),
    );
    await initUserData();

    putSession(
      "kat",
      "s1",
      JSON.stringify({
        id: "s1",
        agentId: "kat",
        title: "New one",
        createdAt: 1,
      }),
    );
    putSession(
      "kat",
      "s2",
      JSON.stringify({
        id: "s2",
        agentId: "kat",
        title: "New two",
        createdAt: 2,
      }),
    );
    sessionFiles.set("kat/s3/session.json", "{not json");
    sessionFiles.set(
      "kat/s4/session.json",
      JSON.stringify({
        id: "s4",
        agentId: "kat",
        title: "Unreadable",
        createdAt: 4,
      }),
    );

    let releaseRead!: () => void;
    const readGate = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    let markReadStarted!: () => void;
    const readReached = new Promise<void>((resolve) => {
      markReadStarted = resolve;
    });
    mockInvoke.mockImplementation(async (cmd, args) => {
      const session = (args as { session?: string } | undefined)?.session;
      if (cmd === "load_session_file" && session === "s1") {
        markReadStarted();
        await readGate;
      }
      if (cmd === "load_session_file" && session === "s4") {
        throw new Error("EACCES");
      }
      return mockBackend(cmd, args);
    });

    const scanning = loadSessionIndex();
    await readReached;
    expect(readSessionMeta("s1")?.title).toBe("Old one");
    expect(readSessionMeta("s2")?.title).toBe("Old two");
    releaseRead();
    await scanning;

    expect(readSessionMeta("s1")?.title).toBe("New one");
    expect(readSessionMeta("s2")?.title).toBe("New two");
    expect(readSessionMeta("s3")).toBeUndefined();
    expect(readSessionMeta("s4")).toBeUndefined();
    expect(
      readSessions("kat")
        .map((m: SessionMeta) => m.id)
        .sort(),
    ).toEqual(["s1", "s2"]);
  });

  it("leaves the previous session map untouched when list_sessions fails", async () => {
    putSession("kat", "s1");
    await initUserData();
    mockInvoke.mockImplementation(async (cmd, args) => {
      if (cmd === "list_sessions") throw new Error("index unreadable");
      return mockBackend(cmd, args);
    });
    await expect(loadSessionIndex()).rejects.toThrow("index unreadable");
    expect(readSessionMeta("s1")?.title).toBe("T");
    expect(readSessions("kat")).toHaveLength(1);
  });
});
