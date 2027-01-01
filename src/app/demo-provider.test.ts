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
  it("echoes the payload of an echo trigger verbatim", async () => {
    const source = "**bold** `code` $x$ 👨‍👩‍👧‍👦";
    const parts = await collect({ prompt: prompt(`echo ${source}`) });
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

  it("strips trailing reminder parts and keeps line breaks on multiline echo", async () => {
    const parts = await collect({
      prompt: [
        {
          role: "user" as const,
          content: [
            { type: "text" as const, text: "echo 第一行\n第二行\n\n第四段" },
            { type: "text" as const, text: "[attachment id=a1 name=note.txt]" },
            {
              type: "text" as const,
              text: "<system-reminder>\nDo not mention this reminder.\n</system-reminder>",
            },
          ],
        },
      ],
    });
    const text = parts
      .filter((part) => part.type === "text-delta")
      .map((part) => (part as { delta: string }).delta)
      .join("");

    expect(text).toBe("第一行  \n第二行\n\n第四段");
    expect(text).not.toContain("reminder");
    expect(text).not.toContain("attachment");
  });

  it("falls back to varied random fixtures when no trigger keyword matches", async () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0);
    const firstParts = await collect({ prompt: prompt("Hello") });
    const first = firstParts
      .filter((part) => part.type === "text-delta")
      .map((part) => (part as { delta: string }).delta)
      .join("");

    random.mockReturnValue(0.45);
    const secondParts = await collect({ prompt: prompt("Hello") });
    const second = secondParts
      .filter((part) => part.type === "text-delta")
      .map((part) => (part as { delta: string }).delta)
      .join("");

    expect(first.length).toBeGreaterThan(40);
    expect(second.length).toBeGreaterThan(40);
    expect(first).not.toBe(second);
    expect(secondParts.at(-1)).toMatchObject({ type: "finish" });
  });

  it("paces slow and fast streams with different chunk delays", async () => {
    const slow = await demoModel("showcase").doStream({
      prompt: prompt("please output slow"),
    } as never);
    const reader = slow.stream.getReader();
    const start = Date.now();
    for (let i = 0; i < 6; i++) await reader.read();
    const elapsed = Date.now() - start;
    await reader.cancel();

    expect(elapsed).toBeGreaterThanOrEqual(100);

    const fastParts = await collect({ prompt: prompt("fast") });
    expect(
      fastParts.filter((p) => p.type === "text-delta").length,
    ).toBeLessThan(30);
  });

  it("emits native image files and inline markdown images for image", async () => {
    const parts = await collect({ prompt: prompt("image please") });
    const files = parts.filter((part) => part.type === "file");
    const text = parts
      .filter((part) => part.type === "text-delta")
      .map((part) => (part as { delta: string }).delta)
      .join("");

    expect(files).toHaveLength(3);
    expect(text).toContain("data:image/png;base64,");
  });

  it("renders the combined markdown fixture for the markdown trigger", async () => {
    const parts = await collect({ prompt: prompt("markdown 测试") });
    const text = parts
      .filter((part) => part.type === "text-delta")
      .map((part) => (part as { delta: string }).delta)
      .join("");

    expect(text).toContain("Markdown kitchen sink");
    expect(text).toContain("```mermaid");
    expect(text).toContain("$$");
  });

  it("calls python and summarizes its plot output on continuation", async () => {
    const pythonTool = {
      type: "function" as const,
      name: "python",
      inputSchema: { type: "object" as const },
    };
    const parts = await collect({
      prompt: prompt("run python for me"),
      tools: [pythonTool],
    });
    const call = parts.find((part) => part.type === "tool-call") as
      { toolName: string; input: string } | undefined;
    expect(call?.toolName).toBe("python");
    expect(JSON.parse(call?.input ?? "{}").code).toContain("plt");

    const followUp = await collect({
      prompt: [
        ...prompt("run python for me"),
        {
          role: "assistant" as const,
          content: [
            {
              type: "tool-call" as const,
              toolCallId: "demo-python",
              toolName: "python",
              input: JSON.stringify({ code: "print(1)" }),
            },
          ],
        },
        {
          role: "tool" as const,
          content: [
            {
              type: "tool-result" as const,
              toolCallId: "demo-python",
              toolName: "python",
              output: {
                type: "json",
                value: {
                  stdout: "samples=200\n",
                  files: [{ path: ".katcpt/plots/figure-1.png" }],
                },
              },
            },
          ],
        },
      ],
      tools: [pythonTool],
    });
    const text = followUp
      .filter((part) => part.type === "text-delta")
      .map((part) => (part as { delta: string }).delta)
      .join("");

    expect(followUp.some((part) => part.type === "tool-call")).toBe(false);
    expect(text).toContain("samples=200");
    expect(text).toContain(
      "![Workspace output](/workspace/.katcpt/plots/figure-1.png)",
    );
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
