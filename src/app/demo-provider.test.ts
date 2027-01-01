import { afterEach, describe, expect, it, vi } from "vitest";
import { demoModel } from "./demo-provider";

afterEach(() => vi.restoreAllMocks());

/** The provider stream is a ReadableStream, which is async iterable here. */
const collect = async (options: Record<string, unknown>) => {
  const result = await demoModel("showcase").doStream(options as never);
  const parts = [];
  for await (const part of result.stream) parts.push(part);
  return parts;
};

const prompt = (text: string) => [
  { role: "user" as const, content: [{ type: "text" as const, text }] },
];

const webSearchTool = {
  type: "function" as const,
  name: "web_search",
  inputSchema: { type: "object" as const },
};

describe("demo provider", () => {
  it("echoes a short prompt verbatim", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.1);
    const source = "**bold** `code` $x$ 👨‍👩‍👧‍👦";
    const parts = await collect({ prompt: prompt(source) });
    const text = parts
      .filter((part) => part.type === "text-delta")
      .map((part) => (part as { delta: string }).delta)
      .join("");

    expect(text).toBe(source);
    expect(parts.at(-1)).toMatchObject({
      type: "finish",
      finishReason: { unified: "stop" },
    });
  });

  it("streams reasoning parts before text for the reasoning trigger", async () => {
    const parts = await collect({ prompt: prompt("reasoning") });
    const types = parts.map((part) => part.type);

    expect(types.indexOf("reasoning-start")).toBeGreaterThanOrEqual(0);
    expect(types.indexOf("reasoning-end")).toBeLessThan(
      types.indexOf("text-start"),
    );
  });

  it("dumps the received model input for the prompt trigger", async () => {
    const parts = await collect({
      prompt: [{ role: "system", content: "Be terse." }, ...prompt("prompt")],
      tools: [webSearchTool],
    });
    const text = parts
      .filter((part) => part.type === "text-delta")
      .map((part) => (part as { delta: string }).delta)
      .join("");

    expect(text).toContain("## Model input dump");
    expect(text).toContain("Be terse.");
    expect(text).toContain('"web_search"');
  });

  it("reports observable environment fields for the env trigger", async () => {
    const parts = await collect({ prompt: prompt("env") });
    const text = parts
      .filter((part) => part.type === "text-delta")
      .map((part) => (part as { delta: string }).delta)
      .join("");

    expect(text).toContain("## Environment snapshot");
    expect(text).toContain('"userAgent"');
    expect(text).toContain('"timeZone"');
  });

  it("calls web_search when the last random slot comes up", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.99);
    const parts = await collect({
      prompt: prompt("Search for something\nand summarize the results"),
      tools: [webSearchTool],
    });
    const call = parts.find((part) => part.type === "tool-call");

    expect(call).toMatchObject({ toolName: "web_search" });
    expect(JSON.parse((call as { input: string }).input)).toEqual({
      query: "assistant-ui draft persistence",
    });
    expect(parts.at(-1)).toMatchObject({
      type: "finish",
      finishReason: { unified: "tool-calls" },
    });
  });

  it("streams the outro when the prompt already has a search result", async () => {
    const parts = await collect({
      prompt: [
        ...prompt("Search for something"),
        {
          role: "tool",
          content: [
            {
              type: "tool-result",
              toolCallId: "call-1",
              toolName: "web_search",
              output: { type: "json", value: { results: [] } },
            },
          ],
        },
      ],
      tools: [webSearchTool],
    });
    const text = parts
      .filter((part) => part.type === "text-delta")
      .map((part) => (part as { delta: string }).delta)
      .join("");

    expect(parts.some((part) => part.type === "tool-call")).toBe(false);
    expect(text).toContain("Each source above");
    expect(parts.at(-1)).toMatchObject({
      type: "finish",
      finishReason: { unified: "stop" },
    });
  });
});
