import { describe, expect, it } from "vitest";
import {
  DEFAULT_TOOLS,
  effectiveTools,
  enabledConnectors,
  hasEnabledTools,
  modelToolNames,
  normalizeAgentTools,
  normalizeToolOverrides,
  TOOL_DEFINITIONS,
} from "./tool-registry";

describe("tool registry", () => {
  it("seeds every catalogue tool on and reports when every one is off", () => {
    expect(TOOL_DEFINITIONS.length).toBeGreaterThan(0);
    for (const tool of TOOL_DEFINITIONS)
      expect(DEFAULT_TOOLS[tool.id]).toBe(true);
    expect(hasEnabledTools(DEFAULT_TOOLS)).toBe(true);
    const off = Object.fromEntries(
      TOOL_DEFINITIONS.map((tool) => [tool.id, false]),
    );
    expect(hasEnabledTools(effectiveTools(DEFAULT_TOOLS, off))).toBe(false);
  });

  it("repairs hand-edited agent switches", () => {
    expect(
      normalizeAgentTools({ websearch: false, fetch: "yes" }),
    ).toMatchObject({
      websearch: false,
      fetch: true,
      python: true,
      recall: true,
    });
  });

  it("keeps only known boolean session overrides", () => {
    expect(
      normalizeToolOverrides({
        websearch: false,
        fetch: true,
        python: "off",
        unknown: false,
      }),
    ).toEqual({ websearch: false, fetch: true });
    expect(normalizeToolOverrides(null)).toEqual({});
    expect(normalizeToolOverrides([])).toEqual({});
  });

  it("lists a connector only while the profile and the agent both allow it", () => {
    const on = { github: { enabled: true } };
    const off = { github: { enabled: false } };
    expect(enabledConnectors({ github: true }, on)).toEqual(["github"]);
    expect(enabledConnectors({ github: false }, on)).toEqual([]);
    expect(enabledConnectors({ github: true }, off)).toEqual([]);
  });

  it("maps switches to the model-facing tool names", () => {
    expect(modelToolNames(DEFAULT_TOOLS, false)).toEqual([
      "web_search",
      "webfetch",
      "python",
      "git",
      "read",
      "write",
      "edit",
      "delete_file",
      "recall",
      "media",
      "question",
    ]);
    expect(modelToolNames(DEFAULT_TOOLS, true).at(-1)).toBe("github");
    const allOff = effectiveTools(
      DEFAULT_TOOLS,
      Object.fromEntries(TOOL_DEFINITIONS.map((tool) => [tool.id, false])),
    );
    expect(modelToolNames(allOff, false)).toEqual([]);
    expect(
      modelToolNames(
        effectiveTools(DEFAULT_TOOLS, { python: false, files: false }),
        false,
      ),
    ).toEqual(["web_search", "webfetch", "recall", "media", "question"]);
  });

  it("applies session overrides over the agent defaults", () => {
    const defaults = normalizeAgentTools({ websearch: true, fetch: false });
    expect(effectiveTools(defaults, { fetch: true, python: false })).toEqual({
      websearch: true,
      fetch: true,
      python: false,
      files: true,
      recall: true,
      media: true,
      question: true,
    });
  });
});
