import { describe, expect, it } from "vitest";
import {
  DEFAULT_AGENT_TOOLS,
  DEFAULT_AGENTS,
  DEFAULT_PREFS,
  seed,
} from "./defaults";
import { DEFAULT_PERSONA } from "./prompt-template";

describe("fresh install seeds", () => {
  it("seeds only Kat with the default persona and safe tool defaults", () => {
    expect(DEFAULT_AGENTS).toHaveLength(1);
    const data = seed();
    const agents = data.profiles[0]?.agents ?? [];
    expect(agents.map((a) => a.id)).toEqual(["kat"]);
    expect(agents[0]?.systemPrompt).toBe(DEFAULT_PERSONA);
    expect(agents[0]?.tools).toEqual(DEFAULT_AGENT_TOOLS);
    expect(agents[0]?.tools).toMatchObject({
      websearch: true,
      fetch: true,
      filesRead: true,
      recall: true,
      media: true,
      question: true,
      python: false,
      git: false,
      filesWrite: false,
      filesDelete: false,
    });
    expect(DEFAULT_PREFS.devMode).toBeTypeOf("boolean");
  });
});
