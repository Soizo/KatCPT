import { describe, expect, it } from "vitest";
import {
  DEFAULT_TOOLS,
  effectiveTools,
  hasEnabledTools,
  normalizeAgentTools,
  normalizeToolOverrides,
  TOOL_DEFINITIONS,
} from "./tool-registry";

describe("tool registry", () => {
  it("seeds every catalogue tool on", () => {
    expect(TOOL_DEFINITIONS.length).toBeGreaterThan(0);
    for (const tool of TOOL_DEFINITIONS)
      expect(DEFAULT_TOOLS[tool.id]).toBe(true);
    expect(hasEnabledTools(DEFAULT_TOOLS)).toBe(true);
  });

  it("repairs hand-edited agent switches", () => {
    expect(
      normalizeAgentTools({ websearch: false, fetch: "yes" }),
    ).toMatchObject({
      websearch: false,
      fetch: true,
      python: true,
      media: true,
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

  it("applies session overrides over the agent defaults", () => {
    const defaults = normalizeAgentTools({ websearch: true, fetch: false });
    expect(effectiveTools(defaults, { fetch: true, python: false })).toEqual({
      websearch: true,
      fetch: true,
      python: false,
      media: true,
      recall: true,
    });
  });

  it("reports when every tool is off", () => {
    expect(
      hasEnabledTools(
        effectiveTools(DEFAULT_TOOLS, {
          websearch: false,
          fetch: false,
          python: false,
          media: false,
          recall: false,
        }),
      ),
    ).toBe(false);
  });
});
