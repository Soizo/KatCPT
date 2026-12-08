// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type {
  CompleteAttachment,
  ThreadMessage,
  ToolCallMessagePart,
} from "@assistant-ui/react";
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
): ToolCallMessagePart => {
  const args = overrides.args ?? { query: "cats" };
  return {
    type: "tool-call",
    toolCallId: "call_1",
    toolName: "web_search",
    args,
    argsText: JSON.stringify(args),
    result: { sources: [] },
    isError: false,
    ...overrides,
  };
};

const assistant = (
  content: ThreadMessage["content"],
  custom: Record<string, unknown> = {},
): ThreadMessage =>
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
      custom,
      steps: [],
    },
  }) as unknown as ThreadMessage;

const user = (
  content: ThreadMessage["content"],
  custom: Record<string, unknown> = {},
): ThreadMessage =>
  ({
    id: "m1",
    role: "user",
    createdAt: new Date(0),
    content,
    attachments: [],
    metadata: { custom },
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

const pythonTool = (): ToolCallMessagePart => {
  const args = {
    code: 'import matplotlib\nprint("hi")\nif a < b & c:\n    print(a & b)',
  };
  return {
    type: "tool-call",
    toolCallId: "call_python",
    toolName: "python",
    args,
    argsText: JSON.stringify(args),
    result: {
      stdout: "hi\n1\n",
      stderr: "",
      files: [],
      deleted: [],
      skipped: [],
      durationMs: 875,
      agent: "kat",
      session: "__LOCALID_x",
    },
    isError: false,
  };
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
      source.indexOf("<katcpt:tool-call>"),
    );
    expect(source.indexOf("<katcpt:tool-call>")).toBeLessThan(
      source.indexOf("after"),
    );
    expect(roundTrip(message)).toEqual(message.content);
  });

  it("round-trips nested args and results", () => {
    const message = assistant([
      tool({
        toolCallId: "call_json",
        args: { query: "a & b", nested: { flag: true } },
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
    expect(source).toContain("<result>plain result</result>");
    expect(source).toContain('<isError t="b">true</isError>');

    expect(roundTrip(message)[0]).toMatchObject({
      result: "plain result",
      isError: true,
    });
  });

  it("makes every part editable, not just tools", () => {
    const message = assistant([
      text("look:"),
      { type: "image", image: "data:image/png;base64,AAAA" },
      {
        type: "file",
        data: "data:text/plain;base64,QQ==",
        mimeType: "text/plain",
        filename: "a.txt",
      },
      { type: "data", name: "progress", data: { done: false } },
      {
        type: "source",
        sourceType: "url",
        id: "s1",
        url: "https://example.com?a=1&b=2",
        title: "Example",
      },
    ]);

    const source = serializeMessageSource(message);
    expect(source).toContain("<katcpt:image>");
    expect(source).toContain("<katcpt:file>");
    expect(source).toContain("<katcpt:data>");
    expect(source).toContain("<katcpt:source>");
    expect(source).toContain("a=1&amp;b=2");
    expect(roundTrip(message)).toEqual(message.content);
  });

  it("keeps a command and its message body as separate editable parts", () => {
    const message = user([
      {
        type: "data",
        name: "command",
        data: { name: "compact" },
      },
      text("keep the API notes"),
    ]);

    const source = serializeMessageSource(message);
    expect(source).toContain("<katcpt:data>");
    expect(source).toContain("<name>command</name>");
    expect(source).toContain("keep the API notes");

    const result = parse(source, message);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.content).toEqual(message.content);
  });

  it("keeps Python code and output readable and exact", () => {
    const message = assistant([pythonTool()]);
    const source = serializeMessageSource(message);

    expect(source).toContain(
      '<code>import matplotlib\nprint("hi")\nif a &lt; b &amp; c:',
    );
    expect(source).not.toContain("\\n");
    expect(roundTrip(message)[0]).toMatchObject({
      type: "tool-call",
      toolName: "python",
      result: {
        stdout: "hi\n1\n",
        durationMs: 875,
        files: [],
      },
    });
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

  it("reports malformed XML on the block's line", () => {
    const message = assistant([reasoning("look around")]);
    const source = serializeMessageSource(message).replace(
      "<text>look around</text>",
      "<text>look around",
    );
    const result = parse(source, message);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("invalid-xml");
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
      errorCode(
        "<katcpt:reasoning>\n<text>x</text>\n</katcpt:reasoning>",
        message,
      ),
    ).toBe("wrong-role");
  });

  it("rejects an unknown katcpt tag", () => {
    const message = assistant([text("hello")]);
    expect(errorCode("<katcpt:nonsense>\n</katcpt:nonsense>", message)).toBe(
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
      .replace(
        "<toolName>web_search</toolName>",
        "<toolName>webfetch</toolName>",
      )
      .replace("<query>cats</query>", "<url>https://example.com</url>")
      .replace('<value t="n">1</value>', '<value t="n">2</value>');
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
      /\n  <result>[\s\S]*?\n  <\/result>/,
      "",
    );
    const result = parse(source, message);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.content[0]).toMatchObject({
      type: "tool-call",
      isError: false,
    });
    expect((result.content[0] as ToolCallMessagePart).result).toBeUndefined();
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

  it("rejects duplicate tool call ids", () => {
    const message = assistant([tool(), tool()]);
    const result = parse(serializeMessageSource(message), message);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("duplicate-id");
  });

  it("preserves redacted reasoning", () => {
    const message = assistant([reasoning("", true)]);
    const source = serializeMessageSource(message);
    expect(source).toContain(
      '<unstable_redacted t="b">true</unstable_redacted>',
    );
    expect(roundTrip(message)[0]).toMatchObject({
      type: "reasoning",
      text: "",
      unstable_redacted: true,
    });
  });

  it("round-trips message custom metadata", () => {
    const message = user([text("hello")], { model: "local/m" });
    const source = serializeMessageSource(message);
    expect(source).toContain("<katcpt:meta>");
    expect(source).toContain("<model>local/m</model>");

    const result = parse(source, message);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.custom).toEqual({ model: "local/m" });
  });

  it("derives a checkpoint summary from the edited text", () => {
    const checkpoint = user([text("## Objective\n- new summary")], {
      compacted: true,
      summary: "old summary",
    });
    const source = serializeMessageSource(checkpoint);
    expect(source).not.toContain("old summary");
    expect(source).toContain('<compacted t="b">true</compacted>');

    const result = parse(source, checkpoint);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.custom).toEqual({
      compacted: true,
      summary: "## Objective\n- new summary",
    });
  });

  it("turns a message into a checkpoint when the meta says so", () => {
    const message = user([text("## Objective\n- summary")]);
    const source = `<katcpt:meta>\n  <compacted t="b">true</compacted>\n</katcpt:meta>\n\n${serializeMessageSource(message)}`;
    const result = parse(source, message);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.custom).toEqual({
      compacted: true,
      summary: "## Objective\n- summary",
    });
  });

  it("drops the checkpoint marker when the meta block is removed", () => {
    const checkpoint = user([text("## Objective\n- summary")], {
      compacted: true,
      summary: "## Objective\n- summary",
    });
    const source = serializeMessageSource(checkpoint).replace(
      /<katcpt:meta>[\s\S]*?<\/katcpt:meta>\n\n/,
      "",
    );
    const result = parse(source, checkpoint);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.custom).toEqual({});
  });

  it("rejects more than one meta block", () => {
    const message = user([text("hello")]);
    const source =
      "<katcpt:meta>\n</katcpt:meta>\n\n<katcpt:meta>\n</katcpt:meta>\n\nhello";
    expect(errorCode(source, message)).toBe("duplicate-meta");
  });

  it("round-trips attachment references without the payload", () => {
    const file: CompleteAttachment = {
      id: "attachment-1",
      type: "document",
      name: "notes.txt",
      contentType: "text/plain",
      content: [text("hello")],
      status: { type: "complete" },
    };
    const message = user([text("hello")]) as ThreadMessage & {
      attachments: CompleteAttachment[];
    };
    message.attachments = [file];

    const source = serializeMessageSource(message);
    expect(source).toContain("<katcpt:attachment>");
    expect(source).toContain("<id>attachment-1</id>");
    expect(source).not.toContain("hello\n</katcpt:attachment>");

    const result = parse(source, message);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.attachments).toEqual([file]);
  });

  it("drops attachments the raw source does not reference", () => {
    const file: CompleteAttachment = {
      id: "attachment-1",
      type: "document",
      name: "notes.txt",
      content: [text("hello")],
      status: { type: "complete" },
    };
    const message = user([text("hello")]) as ThreadMessage & {
      attachments: CompleteAttachment[];
    };
    message.attachments = [file];

    const result = parse("hello", message);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.attachments).toEqual([]);
  });

  it("reports an unknown attachment reference", () => {
    const message = user([text("hello")]);
    const source =
      "<katcpt:attachment>\n  <id>missing</id>\n  <type>document</type>\n  <name>notes.txt</name>\n</katcpt:attachment>\n\nhello";
    expect(errorCode(source, message)).toBe("unknown-attachment");
  });

  it("reports a duplicate attachment reference", () => {
    const file: CompleteAttachment = {
      id: "attachment-1",
      type: "document",
      name: "notes.txt",
      content: [text("hello")],
      status: { type: "complete" },
    };
    const message = user([text("hello")]) as ThreadMessage & {
      attachments: CompleteAttachment[];
    };
    message.attachments = [file];
    const block =
      "<katcpt:attachment>\n  <id>attachment-1</id>\n  <type>document</type>\n  <name>notes.txt</name>\n</katcpt:attachment>";
    expect(errorCode(`${block}\n\n${block}\n\nhello`, message)).toBe(
      "duplicate-attachment",
    );
  });
});
