import { afterEach, describe, expect, it, vi } from "vitest";
import { readSessionMeta, type SessionMeta } from "./user-data";
import {
  clearSessionToolOverrides,
  readSessionToolOverrides,
  rememberSessionToolOverrides,
} from "./session-tools";
import {
  effectiveAgentConnectors,
  normalizeConnectorOverrides,
  applyToolsValve,
  applyToolGroupMask,
  DEFAULT_TOOLS,
  effectiveTools,
  enabledConnectors,
  hasEnabledTools,
  LEGACY_DEFAULT_TOOLS,
  modelToolNames,
  normalizeAgentTools,
  normalizeToolOverrides,
  normalizeToolOverridesV2,
  TOOL_DEFINITIONS,
  TOOL_GROUPS,
  type AgentTools,
  type ToolId,
} from "./tool-registry";

vi.mock("./user-data", () => ({
  readSessionMeta: vi.fn(),
}));

const mockReadSessionMeta = vi.mocked(readSessionMeta);

const ALL_TOOL_IDS: ToolId[] = [
  "websearch",
  "fetch",
  "python",
  "git",
  "filesRead",
  "filesWrite",
  "filesDelete",
  "recall",
  "media",
  "question",
];

const allTools = (value: boolean): AgentTools =>
  Object.fromEntries(ALL_TOOL_IDS.map((id) => [id, value])) as AgentTools;

const toolsWith = (enabled: readonly ToolId[]): AgentTools =>
  ({
    ...allTools(false),
    ...Object.fromEntries(enabled.map((id) => [id, true])),
  }) as AgentTools;

const stubSessionCustom = (
  sessionId: string,
  custom: Record<string, unknown> | undefined,
): void => {
  const meta: SessionMeta = {
    id: sessionId,
    agentId: "kat",
    title: "",
    createdAt: 1,
    ...(custom ? { custom } : {}),
  };
  mockReadSessionMeta.mockImplementation((id) =>
    id === sessionId ? meta : undefined,
  );
};

const SESSION_IDS = [
  "legacy-only",
  "v2-wins",
  "empty-v2",
  "v2-filtered",
  "pending-bridge",
];

afterEach(() => {
  for (const id of SESSION_IDS) clearSessionToolOverrides(id);
  vi.clearAllMocks();
});

describe("tool registry", () => {
  it("defines the ten-tool catalogue with safe defaults for new agents", () => {
    expect(TOOL_DEFINITIONS.map((tool) => tool.id)).toEqual(ALL_TOOL_IDS);
    expect(TOOL_GROUPS.flatMap((group) => [...group.tools]).sort()).toEqual(
      [...ALL_TOOL_IDS].sort(),
    );
    expect(DEFAULT_TOOLS).toEqual({
      websearch: true,
      fetch: true,
      python: false,
      git: false,
      filesRead: true,
      filesWrite: false,
      filesDelete: false,
      recall: true,
      media: true,
      question: true,
    });
    expect(hasEnabledTools(DEFAULT_TOOLS)).toBe(true);
  });

  it("checks only the ten catalogue switches for hasEnabledTools", () => {
    const off = allTools(false);
    expect(hasEnabledTools(off)).toBe(false);
    expect(hasEnabledTools(effectiveTools(DEFAULT_TOOLS, off))).toBe(false);
    // A leftover legacy `files` key never counts as a live switch.
    expect(hasEnabledTools({ ...off, files: true } as AgentTools)).toBe(false);
    for (const id of ALL_TOOL_IDS) {
      expect(hasEnabledTools({ ...off, [id]: true })).toBe(true);
    }
  });

  it("normalizes new-format agent blocks from safe defaults", () => {
    expect(normalizeAgentTools({ filesRead: false })).toEqual({
      ...DEFAULT_TOOLS,
      filesRead: false,
    });
    expect(
      normalizeAgentTools({
        filesWrite: true,
        filesDelete: true,
        python: true,
        websearch: false,
      }),
    ).toEqual({
      ...DEFAULT_TOOLS,
      filesWrite: true,
      filesDelete: true,
      python: true,
      websearch: false,
    });
    // Non-boolean values fall back to the new safe default, not legacy on.
    expect(
      normalizeAgentTools({ filesRead: "no", python: "yes", filesWrite: 1 }),
    ).toEqual(DEFAULT_TOOLS);
    // Legacy keys do not override new-format defaults or survive in output.
    const mixed = normalizeAgentTools({ files: false, filesWrite: true });
    expect(mixed).toEqual({ ...DEFAULT_TOOLS, filesWrite: true });
    expect("files" in mixed).toBe(false);
  });

  it("migrates missing and legacy agent blocks to their old effective permissions", () => {
    const legacyAllOn = {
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
    };
    expect(LEGACY_DEFAULT_TOOLS).toEqual({
      websearch: true,
      fetch: true,
      python: true,
      files: true,
      recall: true,
      media: true,
      question: true,
    });
    for (const value of [undefined, null, {}, []]) {
      const normalized = normalizeAgentTools(value);
      expect(normalized).toEqual(legacyAllOn);
      expect("files" in normalized).toBe(false);
    }

    // Old python gated git too; old files gated every file operation.
    expect(normalizeAgentTools({ python: false })).toEqual({
      ...legacyAllOn,
      python: false,
      git: false,
    });
    expect(normalizeAgentTools({ files: false })).toEqual({
      ...legacyAllOn,
      filesRead: false,
      filesWrite: false,
      filesDelete: false,
    });
    expect(
      normalizeAgentTools({ python: false, files: false, fetch: false }),
    ).toEqual({
      ...legacyAllOn,
      fetch: false,
      python: false,
      git: false,
      filesRead: false,
      filesWrite: false,
      filesDelete: false,
    });
    // Non-boolean legacy keys fall back to the old default (on).
    expect(normalizeAgentTools({ python: "off", files: 0 })).toEqual(
      legacyAllOn,
    );
  });

  it("lets explicit boolean new keys win in mixed legacy agent objects", () => {
    expect(normalizeAgentTools({ python: false, git: true })).toEqual({
      ...normalizeAgentTools(undefined),
      python: false,
      git: true,
    });
    expect(
      normalizeAgentTools({ python: false, files: false, git: true }),
    ).toMatchObject({
      python: false,
      git: true,
      filesRead: false,
      filesWrite: false,
      filesDelete: false,
    });
    for (const result of [
      normalizeAgentTools(undefined),
      normalizeAgentTools({ python: false }),
      normalizeAgentTools({ filesWrite: true }),
    ]) {
      expect(Object.keys(result).sort()).toEqual([...ALL_TOOL_IDS].sort());
      for (const value of Object.values(result))
        expect(typeof value).toBe("boolean");
    }
  });

  it("normalizes legacy sparse session overrides with old expansion rules", () => {
    expect(
      normalizeToolOverrides({
        websearch: false,
        fetch: true,
        python: "off",
        files: null,
        unknown: false,
      }),
    ).toEqual({ websearch: false, fetch: true });
    expect(normalizeToolOverrides(null)).toEqual({});
    expect(normalizeToolOverrides(undefined)).toEqual({});
    expect(normalizeToolOverrides([])).toEqual({});

    expect(normalizeToolOverrides({ python: false })).toEqual({
      python: false,
      git: false,
    });
    expect(normalizeToolOverrides({ python: true })).toEqual({
      python: true,
      git: true,
    });
    expect(normalizeToolOverrides({ files: false })).toEqual({
      filesRead: false,
      filesWrite: false,
      filesDelete: false,
    });
    expect(
      normalizeToolOverrides({
        python: false,
        git: true,
        files: false,
        filesWrite: true,
      }),
    ).toEqual({
      python: false,
      git: true,
      filesRead: false,
      filesWrite: true,
      filesDelete: false,
    });
  });

  it("normalizes V2 sparse session overrides without expanding siblings", () => {
    expect(normalizeToolOverridesV2({ python: false })).toEqual({
      python: false,
    });
    expect(
      normalizeToolOverridesV2({
        git: true,
        filesDelete: false,
        files: false,
        recall: "off",
        unknown: true,
      }),
    ).toEqual({ git: true, filesDelete: false });
    expect(normalizeToolOverridesV2(undefined)).toEqual({});
    expect(normalizeToolOverridesV2([])).toEqual({});
  });

  it("reads stored V2 overrides first and falls back to legacy custom.tools", () => {
    stubSessionCustom("legacy-only", {
      tools: { python: false, files: false },
    });
    expect(readSessionToolOverrides("legacy-only")).toEqual({
      python: false,
      git: false,
      filesRead: false,
      filesWrite: false,
      filesDelete: false,
    });

    stubSessionCustom("v2-wins", {
      tools: { python: false, files: false },
      toolOverridesV2: { git: false },
    });
    expect(readSessionToolOverrides("v2-wins")).toEqual({ git: false });

    // An explicitly present empty V2 map means "no overrides", not legacy fallback.
    stubSessionCustom("empty-v2", {
      tools: { websearch: false },
      toolOverridesV2: {},
    });
    expect(readSessionToolOverrides("empty-v2")).toEqual({});

    stubSessionCustom("v2-filtered", {
      toolOverridesV2: { python: false, files: false },
    });
    expect(readSessionToolOverrides("v2-filtered")).toEqual({
      python: false,
    });
    expect(readSessionToolOverrides(undefined)).toEqual({});
  });

  it("bridges pending V2 overrides until cleared without legacy expansion", () => {
    stubSessionCustom("pending-bridge", {
      tools: { files: false },
      toolOverridesV2: { websearch: false },
    });
    rememberSessionToolOverrides("pending-bridge", { python: false });
    expect(readSessionToolOverrides("pending-bridge")).toEqual({
      python: false,
    });

    clearSessionToolOverrides("pending-bridge");
    expect(readSessionToolOverrides("pending-bridge")).toEqual({
      websearch: false,
    });
  });

  it("applies session overrides over the agent defaults", () => {
    const defaults = normalizeAgentTools({
      filesRead: true,
      websearch: true,
      fetch: false,
    });
    expect(effectiveTools(defaults, { fetch: true, python: false })).toEqual({
      ...DEFAULT_TOOLS,
      fetch: true,
      python: false,
    });
  });

  it("pauses whole groups without touching individual tool switches", () => {
    const tools = normalizeAgentTools({
      filesRead: true,
      websearch: true,
      fetch: false,
    });
    const masked = applyToolGroupMask(tools, ["web", "files"]);
    expect(masked.websearch).toBe(false);
    expect(masked.fetch).toBe(false);
    expect(masked.filesRead).toBe(false);
    expect(applyToolGroupMask(tools, [])).toEqual(tools);
    expect(tools.websearch).toBe(true);
    expect(applyToolsValve(tools, false)).toEqual(allTools(false));
    expect(applyToolsValve(tools, true)).toBe(tools);
  });

  it("merges sparse session connector overrides without mutating defaults", () => {
    const defaults = { github: true, mail: false, gmail: true };
    const overrides = normalizeConnectorOverrides({
      mail: true,
      github: "no",
    });
    expect(effectiveAgentConnectors(defaults, overrides)).toEqual({
      github: true,
      mail: true,
      gmail: true,
    });
    expect(defaults).toEqual({ github: true, mail: false, gmail: true });
  });

  it("lists a connector only while the profile and the agent both allow it", () => {
    const on = {
      github: { enabled: true },
      mail: {
        accounts: [
          {
            id: "default",
            enabled: true,
            backend: "imap" as const,
            server: "imaps://imap.example.com",
            username: "a@example.com",
          },
        ],
      },
      gmail: { accounts: [{ id: "default", enabled: true }] },
    };
    const off = {
      ...on,
      github: { enabled: false },
      gmail: { accounts: [{ id: "default", enabled: false }] },
    };
    const allow = { github: true, mail: true, gmail: true };
    expect(enabledConnectors(allow, on)).toEqual(["github", "mail", "gmail"]);
    expect(
      enabledConnectors(
        { ...allow, github: false, mail: false, gmail: false },
        on,
      ),
    ).toEqual([]);
    expect(enabledConnectors(allow, off)).toEqual(["mail"]);
  });

  it("offers Mail and Gmail while at least one usable account is enabled", () => {
    const allow = { github: false, mail: true, gmail: true };
    const empty = {
      github: { enabled: false },
      mail: { accounts: [] },
      gmail: { accounts: [] },
    };
    expect(enabledConnectors(allow, empty)).toEqual([]);

    // One account on + one off still offers the connector.
    expect(
      enabledConnectors(allow, {
        ...empty,
        mail: {
          accounts: [
            {
              id: "a",
              enabled: false,
              backend: "imap",
              server: "imaps://imap.a.test",
              username: "a@a.test",
            },
            {
              id: "b",
              enabled: true,
              backend: "imap",
              server: "imaps://imap.b.test",
              username: "b@b.test",
            },
          ],
        },
        gmail: {
          accounts: [
            { id: "x", enabled: false },
            { id: "y", enabled: true },
          ],
        },
      }),
    ).toEqual(["mail", "gmail"]);

    // Mail accounts missing server or username do not count as connected.
    expect(
      enabledConnectors(allow, {
        ...empty,
        mail: {
          accounts: [
            {
              id: "draft",
              enabled: true,
              backend: "imap",
              server: "",
              username: "draft@a.test",
            },
          ],
        },
      }),
    ).toEqual([]);
  });

  it("maps switches to model-facing tool names and deduplicates read", () => {
    expect(modelToolNames(DEFAULT_TOOLS, [])).toEqual([
      "web_search",
      "webfetch",
      "read",
      "recall",
      "media",
      "question",
    ]);
    expect(
      modelToolNames(DEFAULT_TOOLS, ["gmail", "github", "mail"]).slice(-3),
    ).toEqual(["github", "mail", "gmail"]);
    expect(modelToolNames(allTools(false), [])).toEqual([]);
    expect(modelToolNames(allTools(false), ["github"])).toEqual(["github"]);

    expect(modelToolNames(toolsWith(["python"]), [])).toEqual(["python"]);
    expect(modelToolNames(toolsWith(["git"]), [])).toEqual(["git"]);
    expect(modelToolNames(toolsWith(["filesRead"]), [])).toEqual(["read"]);
    expect(modelToolNames(toolsWith(["filesWrite"]), [])).toEqual([
      "read",
      "write",
      "edit",
    ]);
    expect(modelToolNames(toolsWith(["filesRead", "filesWrite"]), [])).toEqual([
      "read",
      "write",
      "edit",
    ]);
    expect(modelToolNames(toolsWith(["filesDelete"]), [])).toEqual([
      "delete_file",
    ]);
    expect(modelToolNames(toolsWith(["filesRead", "filesDelete"]), [])).toEqual(
      ["read", "delete_file"],
    );
  });
});
