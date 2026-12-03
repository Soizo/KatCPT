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
  it("streams text deltas for a plain prompt", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.1);
    const parts = await collect({ prompt: prompt("Hello") });
    const text = parts
      .filter((part) => part.type === "text-delta")
      .map((part) => (part as { delta: string }).delta)
      .join("");

    expect(text.length).toBeGreaterThan(0);
    expect(parts.at(-1)).toMatchObject({
      type: "finish",
      finishReason: { unified: "stop" },
    });
  });

  it("calls web_search when the last random slot comes up", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.99);
    const parts = await collect({
      prompt: prompt("Search for something"),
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
