/** Message source editing: one plain-text buffer for a whole message. Text
 * parts stay markdown; reasoning and tool calls use `<katcpt:…>` blocks so
 * they stay readable and editable in the same buffer. */

import type { ThreadMessage, ToolCallMessagePart } from "@assistant-ui/react";

type Content = ThreadMessage["content"];
type MessagePart = Content[number];

export type MessageSourceErrorCode =
  | "invalid-json"
  | "unclosed-tag"
  | "unexpected-tag"
  | "unexpected-text"
  | "missing-name"
  | "bad-format"
  | "bad-attribute"
  | "missing-preserved"
  | "wrong-role";

export type MessageSourceError = {
  code: MessageSourceErrorCode;
  /** 1-based line in the edited source. */
  line: number;
  /** The tag the problem belongs to, when there is one. */
  tag?: string;
};

export type MessageSourceResult =
  { ok: true; content: Content } | { ok: false; error: MessageSourceError };

const OPEN_TAG = /^<katcpt:([a-z][a-z-]*)((?:\s+[a-z-]+="[^"]*")*)\s*>$/;
const SELF_TAG = /^<katcpt:([a-z][a-z-]*)((?:\s+[a-z-]+="[^"]*")*)\s*\/>$/;
const CLOSE_TAG = /^<\/katcpt:([a-z][a-z-]*)>$/;
const ATTRIBUTE = /([a-z-]+)="([^"]*)"/g;
const STRUCTURAL = /^<\/?katcpt:/;

const escapeAttribute = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

const unescapeAttribute = (value: string) =>
  value
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");

type Fence = { char: "`" | "~"; length: number };

const openFence = (line: string): Fence | null => {
  const match = /^ {0,3}(`{3,}|~{3,})/.exec(line);
  if (!match) return null;
  return { char: match[1][0] as "`" | "~", length: match[1].length };
};

const closeFence = (line: string, fence: Fence): boolean => {
  const match = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
  return (
    !!match && match[1][0] === fence.char && match[1].length >= fence.length
  );
};

/** Structural tags never start inside a fenced code block, so a markdown
 * example can show the format without being read as the format. */
const mapTextLines = (text: string, map: (line: string) => string): string => {
  const lines = text.split("\n");
  let fence: Fence | null = null;
  return lines
    .map((line) => {
      if (fence) {
        if (closeFence(line, fence)) fence = null;
        return line;
      }
      const opening = openFence(line);
      if (opening) {
        fence = opening;
        return line;
      }
      return map(line);
    })
    .join("\n");
};

const escapeText = (text: string) =>
  mapTextLines(text, (line) => (STRUCTURAL.test(line) ? `\\${line}` : line));

const unescapeText = (text: string) =>
  mapTextLines(text, (line) =>
    line.startsWith("\\<katcpt:") || line.startsWith("\\</katcpt:")
      ? line.slice(1)
      : line,
  );

const escapeBody = (text: string) =>
  text
    .split("\n")
    .map((line) => (STRUCTURAL.test(line) ? `\\${line}` : line))
    .join("\n");

const unescapeBody = (text: string) => text.replace(/^\\(<\/?katcpt:)/gm, "$1");

const parseAttributes = (raw: string): Record<string, string> | null => {
  const attributes: Record<string, string> = {};
  for (const match of raw.matchAll(ATTRIBUTE)) {
    attributes[match[1]] = unescapeAttribute(match[2]);
  }
  return raw.replace(ATTRIBUTE, "").trim() ? null : attributes;
};

const serializeToolCall = (part: ToolCallMessagePart): string => {
  const lines = [
    `<katcpt:tool-call name="${escapeAttribute(part.toolName)}" id="${escapeAttribute(part.toolCallId)}">`,
    '<katcpt:args format="json">',
    escapeBody(JSON.stringify(part.args ?? {}, null, 2)),
    "</katcpt:args>",
  ];

  if (part.result !== undefined) {
    const text = typeof part.result === "string";
    const body = text
      ? (part.result as string)
      : (JSON.stringify(part.result, null, 2) ?? String(part.result));
    lines.push(
      `<katcpt:result format="${text ? "text" : "json"}" error="${part.isError ? "true" : "false"}">`,
      escapeBody(body),
      "</katcpt:result>",
    );
  }

  lines.push("</katcpt:tool-call>");
  return lines.join("\n");
};

export const serializeMessageSource = (message: ThreadMessage): string => {
  const blocks: string[] = [];

  message.content.forEach((part, index) => {
    if (part.type === "text") {
      if (part.text) blocks.push(escapeText(part.text));
      return;
    }
    if (part.type === "reasoning") {
      const redacted = part.unstable_redacted ? ' redacted="true"' : "";
      blocks.push(
        `<katcpt:reasoning${redacted}>\n${escapeBody(part.text)}\n</katcpt:reasoning>`,
      );
      return;
    }
    if (part.type === "tool-call") {
      blocks.push(serializeToolCall(part));
      return;
    }
    blocks.push(`<katcpt:preserved index="${index}" />`);
  });

  return blocks.join("\n\n");
};

const newToolCallId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? `call_${crypto.randomUUID()}`
    : `call_${Math.random().toString(36).slice(2)}`;

const readBlock = (
  lines: readonly string[],
  start: number,
  tag: string,
  openingLine: number,
):
  | { ok: true; text: string; end: number }
  | { ok: false; error: MessageSourceError } => {
  const body: string[] = [];
  for (let index = start + 1; index < lines.length; index++) {
    const line = lines[index];
    if (line === `</katcpt:${tag}>`) {
      return { ok: true, text: body.join("\n"), end: index };
    }
    if (line.startsWith("<katcpt:") || line.startsWith("</katcpt:")) {
      const close = CLOSE_TAG.exec(line);
      return {
        ok: false,
        error: {
          code: "unexpected-tag",
          line: index + 1,
          tag: close?.[1] ?? OPEN_TAG.exec(line)?.[1] ?? tag,
        },
      };
    }
    body.push(line);
  }
  return {
    ok: false,
    error: { code: "unclosed-tag", line: openingLine, tag },
  };
};

type ToolBody = {
  args?: { text: string; line: number };
  result?: {
    text: string;
    format: "json" | "text";
    error: boolean;
    line: number;
  };
};

const readToolCall = (
  lines: readonly string[],
  start: number,
  openingLine: number,
):
  | { ok: true; body: ToolBody; end: number }
  | { ok: false; error: MessageSourceError } => {
  const body: ToolBody = {};
  for (let index = start + 1; index < lines.length; index++) {
    const line = lines[index];
    if (line === "</katcpt:tool-call>") {
      return { ok: true, body, end: index };
    }
    if (line.startsWith("</katcpt:")) {
      return {
        ok: false,
        error: {
          code: "unexpected-tag",
          line: index + 1,
          tag: CLOSE_TAG.exec(line)?.[1] ?? "tool-call",
        },
      };
    }
    if (!line.trim()) continue;

    const open = OPEN_TAG.exec(line);
    if (!open) {
      return {
        ok: false,
        error: {
          code: line.startsWith("<katcpt:")
            ? "bad-attribute"
            : "unexpected-text",
          line: index + 1,
        },
      };
    }
    if (open[1] !== "args" && open[1] !== "result") {
      return {
        ok: false,
        error: { code: "unexpected-tag", line: index + 1, tag: open[1] },
      };
    }

    const attributes = parseAttributes(open[2]);
    if (!attributes) {
      return { ok: false, error: { code: "bad-attribute", line: index + 1 } };
    }

    const block = readBlock(lines, index, open[1], index + 1);
    if (!block.ok) return block;

    if (open[1] === "args") {
      if (attributes.format !== undefined && attributes.format !== "json") {
        return { ok: false, error: { code: "bad-format", line: index + 1 } };
      }
      if (body.args) {
        return {
          ok: false,
          error: { code: "unexpected-tag", line: index + 1, tag: "args" },
        };
      }
      body.args = { text: block.text, line: index + 1 };
    } else {
      if (body.result) {
        return {
          ok: false,
          error: { code: "unexpected-tag", line: index + 1, tag: "result" },
        };
      }
      const format = attributes.format ?? "json";
      if (format !== "json" && format !== "text") {
        return { ok: false, error: { code: "bad-format", line: index + 1 } };
      }
      const error = attributes.error ?? "false";
      if (error !== "true" && error !== "false") {
        return {
          ok: false,
          error: { code: "bad-attribute", line: index + 1 },
        };
      }
      body.result = {
        text: block.text,
        format,
        error: error === "true",
        line: index + 1,
      };
    }

    index = block.end;
  }

  return {
    ok: false,
    error: { code: "unclosed-tag", line: openingLine, tag: "tool-call" },
  };
};

const parseArgs = (text: string): ToolCallMessagePart["args"] | null => {
  const trimmed = text.trim();
  if (!trimmed) return {};
  try {
    const value: unknown = JSON.parse(trimmed);
    if (typeof value !== "object" || value === null || Array.isArray(value))
      return null;
    return value as ToolCallMessagePart["args"];
  } catch {
    return null;
  }
};

const parseResult = (text: string, format: "json" | "text"): unknown => {
  if (format === "text") return text;
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  return JSON.parse(trimmed);
};

export const parseMessageSource = (
  source: string,
  message: ThreadMessage,
): MessageSourceResult => {
  const lines = source.split(/\r?\n/);
  const content: MessagePart[] = [];
  const reasoningParts = message.content.filter(
    (part) => part.type === "reasoning",
  );
  const toolParts = message.content.filter(
    (part): part is ToolCallMessagePart => part.type === "tool-call",
  );
  const usedToolIds = new Set<string>();
  let reasoningCursor = 0;
  let textLines: string[] = [];
  let fence: Fence | null = null;

  const flushText = () => {
    if (!textLines.length) return;
    const text = unescapeText(textLines.join("\n")).replace(/^\n+|\n+$/g, "");
    textLines = [];
    if (!text.trim()) return;
    content.push({ type: "text", text });
  };

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const lineNumber = index + 1;

    if (fence) {
      textLines.push(line);
      if (closeFence(line, fence)) fence = null;
      continue;
    }

    if (!line.startsWith("<katcpt:") && !line.startsWith("</katcpt:")) {
      const opening = openFence(line);
      if (opening) fence = opening;
      textLines.push(line);
      continue;
    }

    const self = SELF_TAG.exec(line);
    const open = self ? null : OPEN_TAG.exec(line);
    const close = CLOSE_TAG.exec(line);
    if (!self && !open && !close) {
      return { ok: false, error: { code: "bad-attribute", line: lineNumber } };
    }
    if (close) {
      return {
        ok: false,
        error: {
          code: "unexpected-tag",
          line: lineNumber,
          tag: close[1],
        },
      };
    }

    flushText();

    if (self) {
      if (self[1] !== "preserved") {
        return {
          ok: false,
          error: {
            code: "unexpected-tag",
            line: lineNumber,
            tag: self[1],
          },
        };
      }
      const attributes = parseAttributes(self[2]);
      if (!attributes) {
        return {
          ok: false,
          error: { code: "bad-attribute", line: lineNumber },
        };
      }
      const partIndex = Number(attributes.index);
      if (
        !Number.isInteger(partIndex) ||
        partIndex < 0 ||
        partIndex >= message.content.length
      ) {
        return {
          ok: false,
          error: { code: "missing-preserved", line: lineNumber },
        };
      }
      content.push(message.content[partIndex]);
      continue;
    }

    const tag = open![1];
    const attributes = parseAttributes(open![2]);
    if (!attributes) {
      return { ok: false, error: { code: "bad-attribute", line: lineNumber } };
    }

    if (tag === "reasoning") {
      if (message.role !== "assistant") {
        return { ok: false, error: { code: "wrong-role", line: lineNumber } };
      }
      const block = readBlock(lines, index, tag, lineNumber);
      if (!block.ok) return block;
      const original = reasoningParts[reasoningCursor++];
      const text = unescapeBody(block.text);
      const redacted =
        attributes.redacted === undefined
          ? original?.unstable_redacted
          : attributes.redacted === "true";
      content.push({
        ...(original ?? { type: "reasoning" }),
        text,
        ...(redacted ? { unstable_redacted: true } : {}),
      });
      index = block.end;
      continue;
    }

    if (tag === "tool-call") {
      if (message.role !== "assistant") {
        return { ok: false, error: { code: "wrong-role", line: lineNumber } };
      }
      const name = attributes.name;
      if (!name) {
        return {
          ok: false,
          error: { code: "missing-name", line: lineNumber },
        };
      }
      const block = readToolCall(lines, index, lineNumber);
      if (!block.ok) return block;

      const args = parseArgs(block.body.args?.text ?? "");
      if (!args) {
        return {
          ok: false,
          error: {
            code: "invalid-json",
            line: block.body.args?.line ?? lineNumber,
          },
        };
      }

      let result: unknown;
      if (block.body.result) {
        try {
          result = parseResult(
            unescapeBody(block.body.result.text),
            block.body.result.format,
          );
        } catch {
          return {
            ok: false,
            error: {
              code: "invalid-json",
              line: block.body.result.line,
            },
          };
        }
      }

      const requestedId = attributes.id;
      const original =
        (requestedId
          ? toolParts.find(
              (part) =>
                part.toolCallId === requestedId &&
                !usedToolIds.has(part.toolCallId),
            )
          : undefined) ??
        toolParts.find(
          (part) => part.toolName === name && !usedToolIds.has(part.toolCallId),
        );
      const toolCallId = requestedId || original?.toolCallId || newToolCallId();
      usedToolIds.add(toolCallId);

      content.push({
        ...(original ?? {
          type: "tool-call",
          toolCallId,
          toolName: name,
          args: {},
          argsText: "{}",
        }),
        toolName: name,
        toolCallId,
        args,
        argsText: JSON.stringify(args),
        ...(block.body.result
          ? { result, isError: block.body.result.error }
          : { result: undefined, isError: false }),
      });
      index = block.end;
      continue;
    }

    return {
      ok: false,
      error: { code: "unexpected-tag", line: lineNumber, tag },
    };
  }

  flushText();
  return { ok: true, content: content as Content };
};
