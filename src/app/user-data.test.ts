/** Store regression tests: the write path, transcript replay, flush
 * coalescing, failure retry and compaction, all against a mocked Rust
 * byte-mover. */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { DEFAULT_PREFS } from "./defaults";
import {
  getProviderKey,
  hasProviderKey,
  initUserData,
  providerKeyRef,
  readAgents,
  readPrefs,
  readProviders,
  readSessionMessages,
  readSessionMeta,
  readSessions,
  readUserData,
  rememberSessionModel,
  rememberSessionSearch,
  removeProviderKey,
  renameAgentId,
  searchEnabledFor,
  setProviderKey,
  setSearchPreference,
  subscribeUserData,
  userDataLoadFailed,
  userDataSaveFailed,
  writeActiveSessionId,
  writeAgents,
  writePrefs,
  writeProviders,
  writeSessionMessages,
  type Provider,
  type SessionRepository,
} from "./user-data";

const mockInvoke = vi.mocked(invoke);

let yamlDoc: string | null;
let sessionIds: string[];
const sessionFiles = new Map<string, string>();
const keychain = new Map<string, string>();
let appendFailures = 0;
const calls: { cmd: string; args: Record<string, unknown> }[] = [];

const saves = () => calls.filter((c) => c.cmd === "save_user_data");
const appends = () => calls.filter((c) => c.cmd === "append_session_file");
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const meta = (id: string) =>
  JSON.stringify({ id, agentId: "kat", title: "T", createdAt: 1 });

const repo = (text: string): SessionRepository => ({
  messages: [
    {
      message: { id: "m1", role: "user", content: [{ type: "text", text }] },
      parentId: null,
    },
  ],
});

beforeEach(async () => {
  yamlDoc = null;
  sessionIds = [];
  sessionFiles.clear();
  keychain.clear();
  appendFailures = 0;
  calls.length = 0;
  mockInvoke.mockImplementation(async (cmd: string, args?: unknown) => {
    const a = (args ?? {}) as Record<string, unknown>;
    calls.push({ cmd, args: a });
    const key = `${a.session}/${a.name}`;
    switch (cmd) {
      case "load_user_data":
        return yamlDoc;
      case "save_user_data":
        yamlDoc = a.contents as string;
        return null;
      case "list_sessions":
        return sessionIds;
      case "load_session_file":
        return sessionFiles.get(key) ?? null;
      case "save_session_file":
        sessionFiles.set(key, a.contents as string);
        return null;
      case "append_session_file":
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
        for (const k of [...sessionFiles.keys()])
          if (k.startsWith(`${a.session}/`)) sessionFiles.delete(k);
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
  });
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

  it("persists the active session id", async () => {
    const baseline = saves().length;
    writeActiveSessionId("kat", "s1");
    await vi.waitFor(() => expect(saves()).toHaveLength(baseline + 1));
    expect(yamlDoc).toContain("s1");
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
      "    agents:",
      "      - id: kat",
      "        name: Kat",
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
      "    agents:",
      "      - id: kat",
      "        name: Kat",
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
    expect(fonts.emoji).toBe(DEFAULT_PREFS.fonts.emoji);
  });

  it("round-trips a fully valid fonts object through the YAML", async () => {
    const custom = {
      sans: "Inter, sans-serif",
      mono: "var(--font-mono)",
      serif: "Georgia, serif",
      latex: "Latin Modern Math, serif",
      emoji: '"Noto Color Emoji", sans-serif',
    };
    const baseline = saves().length;
    writePrefs({ ...readPrefs(), fonts: custom });
    await vi.waitFor(() => expect(saves()).toHaveLength(baseline + 1));
    await initUserData();
    expect(readPrefs().fonts).toEqual(custom);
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
    expect(readProviders()).toEqual([]);
    const baseline = saves().length;
    let emitted = 0;
    const unsubscribe = subscribeUserData(() => emitted++);
    writeProviders([provider]);
    await vi.waitFor(() => expect(saves()).toHaveLength(baseline + 1));
    expect(emitted).toBeGreaterThan(0);
    expect(readProviders()).toEqual([provider]);
    expect(yamlDoc).toContain("deepseek-reasoner");
    // A reload from the written document keeps every field.
    await initUserData();
    expect(readProviders()).toEqual([provider]);
    unsubscribe();
  });

  it("fills the slot for files written before providers existed", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    agents:",
      "      - id: kat",
      "        name: Kat",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    await initUserData();
    expect(userDataLoadFailed()).toBe(false);
    expect(readProviders()).toEqual([]);
  });

  it("repairs unknown dialects and flags, drops non-string fields", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    agents:",
      "      - id: kat",
      "        name: Kat",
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
    const [repaired] = readProviders();
    expect(repaired.format).toBe("openai-compatible");
    expect(repaired.enabled).toBe(true);
    expect(repaired.baseUrl).toBeUndefined();
    expect(repaired.keyRef).toBeUndefined();
    expect(repaired.models).toEqual([{ id: "m1", enabled: true }]);
  });

  it("flags duplicate provider ids and malformed model entries", async () => {
    const broken = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    agents:",
      "      - id: kat",
      "        name: Kat",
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

describe("agent persona", () => {
  it("round-trips the markdown system prompt through the YAML", async () => {
    const state = readAgents();
    writeAgents({
      ...state,
      agents: state.agents.map((a) =>
        a.id === "kat" ? { ...a, systemPrompt: "# Kat\nBe concise." } : a,
      ),
    });
    await vi.waitFor(() => expect(yamlDoc).toContain("Be concise."));
    await initUserData();
    expect(readAgents().agents.find((a) => a.id === "kat")?.systemPrompt).toBe(
      "# Kat\nBe concise.",
    );
  });

  it("drops a non-string system prompt on read", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    agents:",
      "      - id: kat",
      "        name: Kat",
      "        systemPrompt: 42",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    await initUserData();
    expect(userDataLoadFailed()).toBe(false);
    expect(readAgents().agents[0].systemPrompt).toBeUndefined();
  });
});

describe("agent id rename", () => {
  beforeEach(() => {
    sessionIds = ["s1"];
    sessionFiles.set("s1/session.json", meta("s1"));
  });

  it("moves session ownership and the active id with the rename", async () => {
    await initUserData();
    await renameAgentId("kat", "kat-2");
    expect(readAgents().activeAgentId).toBe("kat-2");
    expect(readAgents().agents.some((a) => a.id === "kat")).toBe(false);
    expect(readSessions("kat-2").map((s) => s.id)).toEqual(["s1"]);
    expect(readSessions("kat")).toEqual([]);
    expect(sessionFiles.get("s1/session.json")).toContain("kat-2");
  });

  it("refuses an id another agent already holds", async () => {
    await initUserData();
    await expect(renameAgentId("kat", "scholar")).rejects.toThrow("taken");
    expect(readAgents().activeAgentId).toBe("kat");
  });
});

describe("model memory", () => {
  beforeEach(() => {
    sessionIds = ["s1"];
    sessionFiles.set("s1/session.json", meta("s1"));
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
    expect(sessionFiles.get("s1/session.json")).toContain("demo/showcase");

    await rememberSessionModel("s2", { value: "deepseek/deepseek-v4-pro" });
    const created = readSessionMeta("s2");
    expect(created?.agentId).toBe("kat");
    expect(created?.model?.value).toBe("deepseek/deepseek-v4-pro");
    expect(sessionFiles.get("s2/session.json")).toContain("deepseek-v4-pro");
  });

  it("drops a malformed agent default model on read", async () => {
    yamlDoc = [
      "profiles:",
      "  - id: default",
      "    name: Default",
      "    agents:",
      "      - id: kat",
      "        name: Kat",
      "        defaultModel: 42",
      "    activeAgentId: kat",
      "activeProfileId: default",
    ].join("\n");
    await initUserData();
    expect(userDataLoadFailed()).toBe(false);
    expect(readAgents().agents[0].defaultModel).toBeUndefined();
  });
});

describe("search toggle", () => {
  beforeEach(() => {
    sessionIds = ["s1"];
    sessionFiles.set("s1/session.json", meta("s1"));
  });

  it("remembers the flag per session and materializes new ones", async () => {
    await initUserData();
    await rememberSessionSearch("s1", true);
    expect(readSessionMeta("s1")?.search).toBe(true);
    expect(sessionFiles.get("s1/session.json")).toContain('"search":true');
    await rememberSessionSearch("s2", false);
    expect(readSessionMeta("s2")?.search).toBe(false);
  });

  it("holds a pick for an unmaterialized session, then the sidecar wins", async () => {
    await initUserData();
    setSearchPreference("s2", true);
    expect(readSessionMeta("s2")).toBeUndefined();
    expect(searchEnabledFor("s2")).toBe(true);

    // The first run materializes the sidecar and clears the pending pick.
    await rememberSessionSearch("s2", false);
    expect(readSessionMeta("s2")?.search).toBe(false);
    expect(searchEnabledFor("s2")).toBe(false);
  });

  it("defaults to on and follows an explicit stored flag", async () => {
    await initUserData();
    // No stored flag means search is on by default.
    expect(searchEnabledFor("s1")).toBe(true);
    setSearchPreference("s1", false);
    expect(searchEnabledFor("s1")).toBe(false);
    await vi.waitFor(() =>
      expect(sessionFiles.get("s1/session.json")).toContain('"search":false'),
    );
    setSearchPreference("s1", true);
    expect(searchEnabledFor("s1")).toBe(true);
  });

  it("drops a malformed search flag on read", async () => {
    sessionFiles.set(
      "s1/session.json",
      JSON.stringify({
        id: "s1",
        agentId: "kat",
        title: "T",
        createdAt: 1,
        search: "yes",
      }),
    );
    await initUserData();
    expect(userDataLoadFailed()).toBe(false);
    expect(readSessionMeta("s1")?.search).toBeUndefined();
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
    sessionIds = ["s1"];
    sessionFiles.set("s1/session.json", meta("s1"));
  });

  it("replays appends, updates and head markers, skipping a torn tail", async () => {
    sessionFiles.set(
      "s1/messages.jsonl",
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

  it("keeps the disk baseline on failure and retries the missing events", async () => {
    await initUserData();
    appendFailures = 1;
    await writeSessionMessages("s1", repo("a"));
    expect(userDataSaveFailed()).toBe(true);
    expect(sessionFiles.get("s1/messages.jsonl")).toBeUndefined();
    await writeSessionMessages("s1", repo("a"));
    expect(appends()).toHaveLength(2);
    expect(userDataSaveFailed()).toBe(false);
    expect(sessionFiles.get("s1/messages.jsonl")).toContain('"append"');
  });

  it("compacts a log bloated by superseded updates on load", async () => {
    const lines = [
      JSON.stringify({ op: "append", item: repo("a").messages[0] }),
    ];
    for (let i = 0; i < 60; i++)
      lines.push(
        JSON.stringify({ op: "update", item: repo(`grow-${i}`).messages[0] }),
      );
    sessionFiles.set("s1/messages.jsonl", lines.join("\n"));
    await initUserData();
    await readSessionMessages("s1");
    const compacted = sessionFiles.get("s1/messages.jsonl") ?? "";
    const kept = compacted.split("\n").filter((line) => line.trim());
    expect(kept).toHaveLength(2); // one append + one head marker
    expect(kept[0]).toContain('"append"');
    expect(kept[0]).toContain("grow-59");
  });
});
