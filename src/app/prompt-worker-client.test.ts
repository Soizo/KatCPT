import { describe, expect, it } from "vitest";
import { resolveAgentPrompts } from "./prompt-worker-client";
import { DEFAULT_TEMPLATE, type PromptContext } from "./prompt-template";

const context: PromptContext = {
  name: "Kat",
  agentId: "kat",
  sessionId: "s1",
  today: "2026-12-08",
  now: "2026-12-08T12:00:00.000Z",
  localDateTime: "2026-12-08-20:12",
  language: "en",
  tools: ["web_search"],
  connects: [],
  model: "GPT-5.4",
};

describe("prompt resolution", () => {
  it("returns the built-in variables alongside the resolved texts", async () => {
    const result = await resolveAgentPrompts({
      context,
      template: DEFAULT_TEMPLATE,
      system: "You are {{name}} on {{model}} with {{tools}}.",
      reminder: "Today is {{today}}",
    });
    expect(result.system).toBe("You are Kat on GPT-5.4 with web_search.");
    expect(result.reminder).toBe("Today is 2026-12-08");
    expect(result.vars).toMatchObject({
      name: "Kat",
      model: "GPT-5.4",
      tools: "web_search",
      connects: "",
      today: "2026-12-08",
    });
    expect(result.unknown).toEqual([]);
  });

  it("merges script variables over the built-ins", async () => {
    const result = await resolveAgentPrompts({
      script: 'return { name: "Override", extra: "42" };',
      context,
      template: DEFAULT_TEMPLATE,
      system: "{{name}} {{extra}}",
    });
    expect(result.system).toBe("Override 42");
    expect(result.vars.name).toBe("Override");
    expect(result.vars.extra).toBe("42");
  });

  it("aggregates unknown names across system and reminder without duplicates", async () => {
    const result = await resolveAgentPrompts({
      context,
      template: DEFAULT_TEMPLATE,
      system: "{{missing}} and {{alsoMissing}}",
      reminder: "{{missing}} again",
    });
    expect(result.unknown).toEqual(["missing", "alsoMissing"]);
    expect(result.system).toBe("{{missing}} and {{alsoMissing}}");
  });
});
