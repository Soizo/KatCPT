import { describe, expect, it } from "vitest";
import { runPromptScript } from "./prompt-script";
import { DEFAULT_VARIABLES_SCRIPT } from "./prompt-template";
import type { PromptContext } from "./prompt-template";

const context: PromptContext = {
  name: "Kat",
  agentId: "kat",
  sessionId: "s1",
  today: "2026-12-08",
  now: "2026-12-08T12:00:00.000Z",
  localDateTime: "2026-12-08-20:12",
  language: "en",
  tools: ["web_search", "webfetch"],
  connects: ["github"],
  model: "GPT-5.4",
};

describe("prompt script", () => {
  it("runs TypeScript and returns flat variables", async () => {
    const vars = await runPromptScript(
      [
        "const n: number = 2;",
        "return { total: n + 1, name: ctx.agent.name, today: ctx.today };",
      ].join("\n"),
      context,
    );
    expect(vars).toEqual({ total: "3", name: "Kat", today: "2026-12-08" });
  });

  it("exposes the configured tool and connector lists to scripts", async () => {
    const vars = await runPromptScript(
      'return { tools: ctx.tools.join("|"), connects: ctx.connects.join("|"), model: ctx.model };',
      context,
    );
    expect(vars).toEqual({
      tools: "web_search|webfetch",
      connects: "github",
      model: "GPT-5.4",
    });
  });

  it("defaults currentDateTime from the script context", async () => {
    const vars = await runPromptScript(DEFAULT_VARIABLES_SCRIPT, context);
    expect(vars).toEqual({
      name: "Kat",
      currentDateTime: "2026-12-08-20:12",
    });
  });

  it("rejects a non-object result", async () => {
    await expect(runPromptScript("return 1;", context)).rejects.toThrow(
      /object/,
    );
  });

  it("rejects a syntax error", async () => {
    await expect(runPromptScript("return {", context)).rejects.toThrow(
      /syntax/i,
    );
  });

  it("keeps the message of a runtime error dumped from QuickJS", async () => {
    await expect(
      runPromptScript('throw new Error("boom");', context),
    ).rejects.toThrow(/boom/);
  });

  it("stops a runaway loop", async () => {
    await expect(
      runPromptScript("while (true) {}", context, 10),
    ).rejects.toThrow(/timed out/i);
  });
});
