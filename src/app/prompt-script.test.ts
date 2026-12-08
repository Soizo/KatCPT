import { describe, expect, it } from "vitest";
import { runPromptScript } from "./prompt-script";
import type { PromptContext } from "./prompt-template";

const context: PromptContext = {
  name: "Kat",
  agentId: "kat",
  sessionId: "s1",
  today: "2026-12-08",
  now: "2026-12-08T12:00:00.000Z",
  currentDateTime: "2026-12-08 20:00:00",
  language: "en",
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

  it("stops a runaway loop", async () => {
    await expect(
      runPromptScript("while (true) {}", context, 10),
    ).rejects.toThrow(/timed out/i);
  });
});
