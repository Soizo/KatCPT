/** Message source editing: one plain-text buffer for a whole message. Text
 * parts stay raw markdown; every other part is a `<katcpt:type>` element whose
 * fields use the universal JSON ⇄ XML codec. Message-level custom metadata
 * travels in the optional `<katcpt:meta>` block, so compaction markers and
 * future per-message info stay editable too. */

import type {
  CompleteAttachment,
  ThreadMessage,
  ToolCallMessagePart,
} from "@assistant-ui/react";
import {
  MarkupError,
  markupLine,
  parseBlock,
  serializeBlock,
} from "./json-markup";

type Content = ThreadMessage["content"];
type MessagePart = Content[number];

export type MessageSourceErrorCode =
  | "unclosed-tag"
  | "unexpected-tag"
  | "unexpected-text"
  | "bad-attribute"
  | "missing-name"
  | "wrong-role"
  | "invalid-xml"
  | "bad-type"
  | "bad-value"
  | "bad-field"
  | "missing-field"
  | "duplicate-key"
  | "duplicate-meta"
  | "duplicate-id"
  | "unknown-attachment"
  | "duplicate-attachment";

export type MessageSourceError = {
  code: MessageSourceErrorCode;
  /** 1-based line in the edited source. */
  line: number;
  /** The tag the problem belongs to, when there is one. */
  tag?: string;
  /** The field a missing or malformed value belongs to. */
  field?: string;
  /** The attachment reference the error is about. */
  attachmentId?: string;
};

export type MessageSourceResult =
  | {
      ok: true;
      content: Content;
      custom: Record<string, unknown>;
      attachments: readonly CompleteAttachment[];
    }
  | { ok: false; error: MessageSourceError };

const OPEN_TAG = /^<katcpt:([a-z][a-z-]*)((?:\s+[A-Za-z:_-]+="[^"]*")*)\s*>$/;
const SELF_TAG = /^<katcpt:([a-z][a-z-]*)((?:\s+[A-Za-z:_-]+="[^"]*")*)\s*\/>$/;
const CLOSE_TAG = /^<\/katcpt:([a-z][a-z-]*)>$/;
const STRUCTURAL = /^<\/?katcpt:/;

const USER_PARTS = new Set(["image", "file", "data", "audio"]);
const ASSISTANT_PARTS = new Set([
  "reasoning",
  "tool-call",
  "source",
  "file",
  "image",
  "data",
  "generative-ui",
]);
const KNOWN_PARTS = new Set([...USER_PARTS, ...ASSISTANT_PARTS]);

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

/** Raw markdown text keeps a line that looks like a part tag as text. */
const escapeText = (text: string): string =>
  mapTextLines(text, (line) => (STRUCTURAL.test(line) ? `\\${line}` : line));

const unescapeText = (text: string): string =>
  mapTextLines(text, (line) =>
    line.startsWith("\\<katcpt:") || line.startsWith("\\</katcpt:")
      ? line.slice(1)
      : line,
  );

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const newToolCallId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? `call_${crypto.randomUUID()}`
    : `call_${Math.random().toString(36).slice(2)}`;

const fail = (
  code: MessageSourceErrorCode,
  line: number,
  tag?: string,
): { ok: false; error: MessageSourceError } => ({
  ok: false,
  error: { code, line, ...(tag ? { tag } : {}) },
});

const failField = (
  code: MessageSourceErrorCode,
  line: number,
  tag: string,
  field: string,
): { ok: false; error: MessageSourceError } => ({
  ok: false,
  error: { code, line, tag, field },
});

const failAttachment = (
  code: "unknown-attachment" | "duplicate-attachment",
  line: number,
  attachmentId: string,
): { ok: false; error: MessageSourceError } => ({
  ok: false,
  error: { code, line, tag: "attachment", attachmentId },
});

type Block =
  | { ok: true; text: string; end: number }
  | { ok: false; error: MessageSourceError };

const readBlock = (
  lines: readonly string[],
  start: number,
  tag: string,
  openingLine: number,
): Block => {
  const body: string[] = [];
  for (let index = start + 1; index < lines.length; index++) {
    const line = lines[index];
    if (line === `</katcpt:${tag}>`)
      return { ok: true, text: body.join("\n"), end: index };
    if (line.startsWith("<katcpt:") || line.startsWith("</katcpt:")) {
      const close = CLOSE_TAG.exec(line);
      const open = OPEN_TAG.exec(line);
      return {
        ok: false,
        error: {
          code: "unexpected-tag",
          line: index + 1,
          tag: close?.[1] ?? open?.[1] ?? tag,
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

const markupError = (error: unknown, blockLine: number): MessageSourceError => {
  if (error instanceof MarkupError) {
    const relative = markupLine(error);
    return {
      code: error.code,
      line: relative ? blockLine + relative - 1 : blockLine,
    };
  }
  return { code: "invalid-xml", line: blockLine };
};

const parseFields = (
  tag: string,
  body: string,
  line: number,
):
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; error: MessageSourceError } => {
  try {
    return { ok: true, value: parseBlock(tag, body) };
  } catch (error) {
    return { ok: false, error: markupError(error, line) };
  }
};

const buildPart = (
  tag: string,
  body: string,
  line: number,
  message: ThreadMessage,
  usedToolIds: Set<string>,
):
  | { ok: true; value: MessagePart }
  | { ok: false; error: MessageSourceError } => {
  const allowed = message.role === "assistant" ? ASSISTANT_PARTS : USER_PARTS;
  if (!KNOWN_PARTS.has(tag)) return fail("unexpected-tag", line, tag);
  if (!allowed.has(tag)) return fail("wrong-role", line, tag);

  const parsed = parseFields(tag, body, line);
  if (!parsed.ok) return parsed;
  const fields = parsed.value;

  if (tag === "reasoning") {
    if (typeof fields.text !== "string")
      return failField("missing-field", line, tag, "text");
    if (
      fields.unstable_redacted !== undefined &&
      typeof fields.unstable_redacted !== "boolean"
    )
      return failField("bad-field", line, tag, "unstable_redacted");
    return {
      ok: true,
      value: { ...fields, type: "reasoning" } as MessagePart,
    };
  }

  if (tag === "tool-call") {
    if (typeof fields.toolName !== "string" || !fields.toolName)
      return fail("missing-name", line, tag);
    const args = fields.args === undefined ? {} : fields.args;
    if (!isRecord(args)) return failField("bad-field", line, tag, "args");
    if (
      fields.toolCallId !== undefined &&
      typeof fields.toolCallId !== "string"
    )
      return failField("bad-field", line, tag, "toolCallId");
    const requestedId =
      typeof fields.toolCallId === "string" && fields.toolCallId
        ? fields.toolCallId
        : undefined;
    const toolCallId = requestedId ?? newToolCallId();
    if (usedToolIds.has(toolCallId)) return fail("duplicate-id", line, tag);
    usedToolIds.add(toolCallId);
    const isError = fields.isError === undefined ? false : fields.isError;
    if (typeof isError !== "boolean")
      return failField("bad-field", line, tag, "isError");
    const value = {
      ...fields,
      type: "tool-call",
      toolName: fields.toolName,
      toolCallId,
      args: args as ToolCallMessagePart["args"],
      argsText: JSON.stringify(args),
      isError,
    } as ToolCallMessagePart;
    return { ok: true, value };
  }

  if (tag === "image") {
    if (typeof fields.image !== "string")
      return failField("missing-field", line, tag, "image");
  } else if (tag === "file") {
    if (typeof fields.data !== "string")
      return failField("missing-field", line, tag, "data");
    if (typeof fields.mimeType !== "string")
      return failField("missing-field", line, tag, "mimeType");
  } else if (tag === "data") {
    if (typeof fields.name !== "string")
      return failField("missing-field", line, tag, "name");
  } else if (tag === "source") {
    if (typeof fields.id !== "string")
      return failField("missing-field", line, tag, "id");
    if (fields.sourceType === "url") {
      if (typeof fields.url !== "string")
        return failField("missing-field", line, tag, "url");
    } else if (fields.sourceType === "document") {
      if (typeof fields.title !== "string")
        return failField("missing-field", line, tag, "title");
      if (typeof fields.mediaType !== "string")
        return failField("missing-field", line, tag, "mediaType");
    } else {
      return failField("bad-field", line, tag, "sourceType");
    }
  } else if (tag === "audio") {
    const audio = fields.audio;
    if (
      !isRecord(audio) ||
      typeof audio.data !== "string" ||
      (audio.format !== "mp3" && audio.format !== "wav")
    )
      return failField("missing-field", line, tag, "audio");
  } else if (tag === "generative-ui") {
    if (!isRecord(fields.spec))
      return failField("missing-field", line, tag, "spec");
  }

  return {
    ok: true,
    value: { ...fields, type: tag } as MessagePart,
  };
};

/** The newest checkpoint's summary is the message text, not a second field
 * the person has to keep in sync. */
const withDerivedSummary = (
  content: Content,
  custom: Record<string, unknown>,
): Record<string, unknown> => {
  if (custom.compacted !== true) return custom;
  const summary = content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
  return { ...custom, summary };
};

export const serializeMessageSource = (message: ThreadMessage): string => {
  const blocks: string[] = [];
  const custom = { ...(message.metadata.custom ?? {}) };
  if (custom.compacted === true) delete custom.summary;
  if (Object.keys(custom).length) blocks.push(serializeBlock("meta", custom));

  // Attachments are references, not payloads: the normal editor owns the
  // bytes, and raw source only names which stored attachments survive.
  for (const attachment of message.attachments ?? []) {
    blocks.push(
      serializeBlock("attachment", {
        id: attachment.id,
        type: attachment.type,
        name: attachment.name,
        ...(attachment.contentType
          ? { contentType: attachment.contentType }
          : {}),
      }),
    );
  }

  for (const part of message.content) {
    if (part.type === "text") {
      if (part.text) blocks.push(escapeText(part.text));
      continue;
    }
    const fields = { ...(part as unknown as Record<string, unknown>) };
    delete fields.type;
    if (part.type === "tool-call") {
      delete fields.argsText;
      if (fields.args === undefined) fields.args = {};
      if (fields.isError === undefined) fields.isError = false;
    }
    blocks.push(serializeBlock(part.type, fields));
  }

  return blocks.join("\n\n");
};

export const parseMessageSource = (
  source: string,
  message: ThreadMessage,
): MessageSourceResult => {
  const lines = source.split(/\r?\n/);
  const content: MessagePart[] = [];
  const usedToolIds = new Set<string>();
  const storedAttachments = new Map(
    (message.attachments ?? []).map((attachment) => [
      attachment.id,
      attachment,
    ]),
  );
  const usedAttachmentIds = new Set<string>();
  const attachments: CompleteAttachment[] = [];
  let custom: Record<string, unknown> = {};
  let sawMeta = false;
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
    if (!self && !open && !close) return fail("bad-attribute", lineNumber);
    if (close) return fail("unexpected-tag", lineNumber, close[1]);

    flushText();
    const tag = self ? self[1] : open![1];
    const attributes = self ? self[2] : open![2];
    if (attributes.trim()) return fail("bad-attribute", lineNumber, tag);

    let body = "";
    if (!self) {
      const block = readBlock(lines, index, tag, lineNumber);
      if (!block.ok) return { ok: false, error: block.error };
      body = block.text;
      index = block.end;
    }

    if (tag === "meta") {
      if (sawMeta) return fail("duplicate-meta", lineNumber);
      sawMeta = true;
      const parsed = parseFields(tag, body, lineNumber);
      if (!parsed.ok) return { ok: false, error: parsed.error };
      custom = parsed.value;
      continue;
    }

    if (tag === "attachment") {
      const parsed = parseFields(tag, body, lineNumber);
      if (!parsed.ok) return { ok: false, error: parsed.error };
      const id = parsed.value.id;
      if (typeof id !== "string" || !id)
        return failField("missing-field", lineNumber, tag, "id");
      if (usedAttachmentIds.has(id))
        return failAttachment("duplicate-attachment", lineNumber, id);
      const stored = storedAttachments.get(id);
      if (!stored) return failAttachment("unknown-attachment", lineNumber, id);
      usedAttachmentIds.add(id);
      attachments.push(stored);
      continue;
    }

    const part = buildPart(tag, body, lineNumber, message, usedToolIds);
    if (!part.ok) return { ok: false, error: part.error };
    content.push(part.value);
  }

  flushText();
  return {
    ok: true,
    content: content as Content,
    custom: withDerivedSummary(content as Content, custom),
    attachments,
  };
};
