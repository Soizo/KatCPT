import { describe, expect, it } from "vitest";
import {
  AGENT_TEMPLATES,
  DEFAULT_AGENT_TOOLS,
  DEFAULT_AGENTS,
  DEFAULT_PREFS,
  seed,
} from "./defaults";
import { DEFAULT_PERSONA } from "./prompt-template";

describe("fresh install seeds and agent templates", () => {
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
  });

  it("gives Scholar and Coder genuinely distinct prompts and tool configs", () => {
    const scholar = AGENT_TEMPLATES.find((tpl) => tpl.id === "scholar");
    const coder = AGENT_TEMPLATES.find((tpl) => tpl.id === "coder");
    expect(scholar?.systemPrompt?.trim()).toBeTruthy();
    expect(coder?.systemPrompt?.trim()).toBeTruthy();
    expect(scholar?.systemPrompt).not.toBe(coder?.systemPrompt);
    expect(scholar?.tools).not.toEqual(coder?.tools);
    expect(scholar?.tools).toMatchObject({
      python: true,
      filesWrite: false,
      git: false,
    });
    expect(coder?.tools).toMatchObject({
      python: true,
      git: true,
      filesWrite: true,
      filesDelete: false,
    });
    expect(DEFAULT_PREFS.devMode).toBeTypeOf("boolean");
  });
});
