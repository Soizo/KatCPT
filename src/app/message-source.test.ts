import { describe, expect, it } from "vitest";
import type { ThreadMessage, ToolCallMessagePart } from "@assistant-ui/react";
import {
  parseMessageSource,
  serializeMessageSource,
  type MessageSourceErrorCode,
} from "./message-source";

const text = (value: string) => ({ type: "text" as const, text: value });

const reasoning = (value: string, redacted = false) => ({
  type: "reasoning" as const,
  text: value,
  ...(redacted ? { unstable_redacted: true } : {}),
});

const tool = (
  overrides: Partial<ToolCallMessagePart> = {},
): ToolCallMessagePart => ({
  type: "tool-call",
  toolCallId: "call_1",
  toolName: "web_search",
  args: { query: "cats" },
  argsText: '{"query":"cats"}',
  result: { sources: [] },
  isError: false,
  ...overrides,
});

const assistant = (content: ThreadMessage["content"]): ThreadMessage =>
  ({
    id: "m1",
    role: "assistant",
    createdAt: new Date(0),
    content,
    status: { type: "complete", reason: "unknown" },
    metadata: {
      unstable_state: null,
      unstable_annotations: [],
      unstable_data: [],
      custom: {},
      steps: [],
    },
  }) as unknown as ThreadMessage;

const user = (content: ThreadMessage["content"]): ThreadMessage =>
  ({
    id: "m1",
    role: "user",
    createdAt: new Date(0),
    content,
    attachments: [],
    metadata: { custom: {} },
  }) as unknown as ThreadMessage;

const parse = (source: string, message: ThreadMessage) =>
  parseMessageSource(source, message);

const roundTrip = (message: ThreadMessage) => {
  const result = parse(serializeMessageSource(message), message);
  expect(result.ok).toBe(true);
  return result.ok ? result.content : [];
};

const errorCode = (source: string, message: ThreadMessage) => {
  const result = parse(source, message);
  expect(result.ok).toBe(false);
  return result.ok ? null : (result.error.code as MessageSourceErrorCode);
};

describe("message source", () => {
  it("keeps a plain markdown message untouched", () => {
    const message = assistant([text("# Title\n\nSome **bold** text.")]);
    expect(serializeMessageSource(message)).toBe(
      "# Title\n\nSome **bold** text.",
    );
    expect(roundTrip(message)).toEqual(message.content);
  });

  it("preserves the order of text, thinking and tools", () => {
    const message = assistant([
      reasoning("look around"),
      text("before"),
      tool(),
      text("after"),
    ]);
    const source = serializeMessageSource(message);

    expect(source.indexOf("<katcpt:reasoning>")).toBeLessThan(
      source.indexOf("before"),
    );
    expect(source.indexOf("before")).toBeLessThan(
      source.indexOf("<katcpt:tool-call"),
    );
    expect(source.indexOf("<katcpt:tool-call")).toBeLessThan(
      source.indexOf("after"),
    );
    expect(roundTrip(message)).toEqual(message.content);
  });

  it("round-trips JSON args and results", () => {
    const message = assistant([
      tool({
        toolCallId: "call_json",
        args: { query: "a & b", nested: { flag: true } },
        argsText: '{"query":"a & b","nested":{"flag":true}}',
        result: { sources: [{ title: "one", url: "https://example.com" }] },
      }),
    ]);
    const parsed = roundTrip(message)[0];

    expect(parsed).toMatchObject({
      type: "tool-call",
      toolCallId: "call_json",
      toolName: "web_search",
      args: { query: "a & b", nested: { flag: true } },
      result: { sources: [{ title: "one", url: "https://example.com" }] },
      isError: false,
    });
  });

  it("keeps a text result a string and marks errors", () => {
    const message = assistant([
      tool({
        toolCallId: "call_text",
        result: "plain result",
        isError: true,
      }),
    ]);
    const source = serializeMessageSource(message);
    expect(source).toContain('format="text"');
    expect(source).toContain('error="true"');

    expect(roundTrip(message)[0]).toMatchObject({
      result: "plain result",
      isError: true,
    });
  });

  it("preserves a part it cannot edit", () => {
    const image = {
      type: "image" as const,
      image: "data:image/png;base64,AAAA",
    };
    const message = assistant([text("look:"), image]);
    const source = serializeMessageSource(message);
    expect(source).toContain('<katcpt:preserved index="1" />');
    expect(roundTrip(message)).toEqual(message.content);
  });

  it("does not treat tags inside a fenced code block as structure", () => {
    const body =
      "```markdown\n<katcpt:reasoning>\nhi\n</katcpt:reasoning>\n```";
    const message = assistant([text(body)]);
    const source = serializeMessageSource(message);
    expect(source).toBe(body);
    expect(roundTrip(message)).toEqual(message.content);
  });

  it("escapes a literal structural line in text", () => {
    const body = "before\n<katcpt:reasoning>\nafter";
    const message = assistant([text(body)]);
    const source = serializeMessageSource(message);
    expect(source).toContain("\\<katcpt:reasoning>");
    expect(roundTrip(message)).toEqual(message.content);
  });

  it("reports malformed tool JSON on the block's line", () => {
    const message = assistant([tool()]);
    const source = serializeMessageSource(message).replace(
      '"query": "cats"',
      '"query": cats',
    );
    const result = parse(source, message);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("invalid-json");
    expect(result.error.line).toBeGreaterThan(0);
  });

  it("reports an unclosed tag at its opening line", () => {
    const message = assistant([tool()]);
    const source = serializeMessageSource(message).replace(
      "</katcpt:tool-call>",
      "",
    );
    const result = parse(source, message);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatchObject({
      code: "unclosed-tag",
      tag: "tool-call",
    });
  });

  it("rejects thinking and tools on a user message", () => {
    const message = user([text("hello")]);
    expect(
      errorCode("<katcpt:reasoning>\nthinking\n</katcpt:reasoning>", message),
    ).toBe("wrong-role");
  });

  it("rejects an unknown katcpt tag", () => {
    const message = assistant([text("hello")]);
    expect(errorCode("<katcpt:nonsense>\nx\n</katcpt:nonsense>", message)).toBe(
      "unexpected-tag",
    );
  });

  it("lets the edited tool name, args and result replace the originals", () => {
    const message = assistant([
      tool({
        toolCallId: "call_edit",
        result: { value: 1 },
      }),
    ]);
    const source = serializeMessageSource(message)
      .replace('name="web_search"', 'name="webfetch"')
      .replace('"query": "cats"', '"url": "https://example.com"')
      .replace('"value": 1', '"value": 2');
    const result = parse(source, message);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.content[0]).toMatchObject({
      type: "tool-call",
      toolCallId: "call_edit",
      toolName: "webfetch",
      args: { url: "https://example.com" },
      result: { value: 2 },
    });
  });

  it("drops a tool result when its block is deleted", () => {
    const message = assistant([tool()]);
    const source = serializeMessageSource(message).replace(
      /<katcpt:result[\s\S]*?<\/katcpt:result>/,
      "",
    );
    const result = parse(source, message);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.content[0]).toMatchObject({
      type: "tool-call",
      result: undefined,
      isError: false,
    });
  });

  it("matches repeated tool calls by id", () => {
    const first = tool({
      toolCallId: "call_a",
      args: { query: "a" },
      result: "A",
    });
    const second = tool({
      toolCallId: "call_b",
      args: { query: "b" },
      result: "B",
    });
    const message = assistant([first, second]);
    const content = roundTrip(message);

    expect(content[0]).toMatchObject({ toolCallId: "call_a", result: "A" });
    expect(content[1]).toMatchObject({ toolCallId: "call_b", result: "B" });
  });

  it("preserves redacted reasoning", () => {
    const message = assistant([reasoning("", true)]);
    const source = serializeMessageSource(message);
    expect(source).toContain('redacted="true"');
    expect(roundTrip(message)[0]).toMatchObject({
      type: "reasoning",
      text: "",
      unstable_redacted: true,
    });
  });
});
