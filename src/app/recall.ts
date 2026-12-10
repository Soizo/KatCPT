/** Model-facing recall over the open conversation. Compaction keeps a
 * summary on the wire and the tool drops older tool results, so the model
 * needs a deliberate way back to the full stored text. Search finds message
 * ids; read returns one message in chunks until `nextOffset` is absent. The
 * UI may collapse long reasoning or tool cards, but this reads the stored
 * content, never the collapsed preview. */

import type { ThreadMessage } from "@assistant-ui/react";
import { jsonSchema, tool } from "ai";
import { isCommandMessage } from "./command-message";

export type RecallMatch = {
  id: string;
  role: string;
  createdAt: string;
  snippet: string;
  chars: number;
};

export type RecallResult =
  | { action: "search"; matches: RecallMatch[]; error?: undefined }
  | {
      action: "read";
      id: string;
      role: string;
      createdAt: string;
      offset: number;
      chars: number;
      content: string;
      nextOffset?: number;
      error?: undefined;
    }
  | { error: string };

export type RecallArgs = {
  action: "search" | "read";
  query?: string;
  id?: string;
  offset?: number;
  limit?: number;
};

const SEARCH_LIMIT = 6;
const MAX_SEARCH_LIMIT = 50;
const MAX_READ_LIMIT = 8_000;
const MIN_READ_LIMIT = 200;

const safeJson = (value: unknown): string => {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
};

const iso = (value: Date): string => {
  try {
    return new Date(value).toISOString();
  } catch {
    return "";
  }
};

/** One message as the model can read it, including reasoning, tool calls and
 * results, and text attachments. Images and other binaries stay as labels. */
export const recallText = (message: ThreadMessage): string => {
  const blocks: string[] = [];
  for (const part of message.content) {
    if (part.type === "text") blocks.push(part.text);
    else if (part.type === "reasoning")
      blocks.push(`[reasoning]\n${part.text}`);
    else if (part.type === "tool-call") {
      const result =
        part.result === undefined ? "[no result]" : safeJson(part.result);
      blocks.push(
        `[tool ${part.toolName}] ${safeJson(part.args)}\n[${
          part.isError ? "error" : "result"
        }] ${result}`,
      );
    } else if (part.type === "image") blocks.push("[image]");
    else if (part.type === "file")
      blocks.push(`[file ${part.filename ?? part.mimeType}]`);
    else if (part.type === "data") blocks.push(`[data ${part.name}]`);
    else blocks.push(`[${part.type}]`);
  }
  for (const attachment of message.attachments ?? []) {
    const text = attachment.content
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n");
    blocks.push(
      text
        ? `[attachment ${attachment.name ?? "file"}]\n${text}`
        : `[attachment ${attachment.name ?? "file"}]`,
    );
  }
  return blocks.join("\n\n");
};

const isCheckpoint = (message: ThreadMessage): boolean =>
  message.role === "user" && message.metadata?.custom?.compacted === true;

const searchable = (messages: readonly ThreadMessage[]) =>
  messages.flatMap((message) => {
    if (message.role !== "user" && message.role !== "assistant") return [];
    if (isCommandMessage(message) || isCheckpoint(message)) return [];
    const text = recallText(message);
    return [{ message, text, lower: text.toLowerCase() }];
  });

const snippetAround = (text: string, terms: readonly string[]): string => {
  const lower = text.toLowerCase();
  let at = -1;
  for (const term of terms) {
    const found = lower.indexOf(term);
    if (found !== -1 && (at === -1 || found < at)) at = found;
  }
  if (at === -1) at = 0;
  const start = Math.max(0, at - 200);
  const end = Math.min(text.length, at + 300);
  const body = text.slice(start, end).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "…" : ""}${body}${end < text.length ? "…" : ""}`;
};

export const recallTool = (messages: readonly ThreadMessage[]) => {
  let index: ReturnType<typeof searchable> | undefined;
  const entries = () => (index ??= searchable(messages));

  return tool({
    description:
      "Recall an earlier part of this conversation when a detail is missing, especially after compaction. action=search finds matching messages and returns their ids, roles, dates and snippets; search covers the stored text, reasoning and tool results. action=read returns one message's full text in chunks: pass its id, then repeat with nextOffset until nextOffset is absent when the whole message matters. The visible conversation may collapse long parts; this tool reads the stored text.",
    inputSchema: jsonSchema<RecallArgs>({
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["search", "read"],
          description: "Find messages, or read one message by id.",
        },
        query: {
          type: "string",
          description: "Words to find for action=search.",
        },
        id: {
          type: "string",
          description: "Message id returned by search, for action=read.",
        },
        offset: {
          type: "integer",
          minimum: 0,
          description: "Character offset for action=read (default 0).",
        },
        limit: {
          type: "integer",
          minimum: 1,
          // The shared ceiling is read's; the description names each action's cap.
          maximum: MAX_READ_LIMIT,
          description: `Matches for action=search (default ${SEARCH_LIMIT}, max ${MAX_SEARCH_LIMIT}), or characters for action=read (default 4000, max ${MAX_READ_LIMIT}).`,
        },
      },
      required: ["action"],
    }),
    execute: ({ action, query, id, offset, limit }): RecallResult => {
      if (action === "read") {
        const wanted = id?.trim();
        if (!wanted) return { error: "action=read needs a message id." };
        const message = messages.find((entry) => entry.id === wanted);
        if (!message) return { error: `No message with id ${wanted}.` };
        const text = recallText(message);
        const start = Math.max(
          0,
          Math.min(
            text.length,
            Number.isFinite(offset) ? Math.trunc(offset ?? 0) : 0,
          ),
        );
        const take = Math.max(
          MIN_READ_LIMIT,
          Math.min(
            MAX_READ_LIMIT,
            Number.isFinite(limit) ? Math.trunc(limit ?? 4000) : 4000,
          ),
        );
        const end = Math.min(text.length, start + take);
        return {
          action: "read",
          id: message.id,
          role: message.role,
          createdAt: iso(message.createdAt),
          offset: start,
          chars: text.length,
          content: text.slice(start, end),
          ...(end < text.length ? { nextOffset: end } : {}),
        };
      }

      const terms = (query ?? "")
        .toLowerCase()
        .split(/\s+/)
        .filter((term) => term.length > 0);
      if (terms.length === 0) return { error: "action=search needs a query." };

      const scored = entries().flatMap((entry) => {
        let score = 0;
        let distinct = 0;
        for (const term of terms) {
          let at = entry.lower.indexOf(term);
          let hits = 0;
          while (at !== -1) {
            hits++;
            at = entry.lower.indexOf(term, at + term.length);
          }
          score += hits;
          if (hits > 0) distinct++;
        }
        return score > 0 ? [{ ...entry, score, distinct }] : [];
      });
      const allTerms = scored.filter(
        (entry) => entry.distinct === terms.length,
      );
      const pool = allTerms.length > 0 ? allTerms : scored;
      const count = Math.min(
        MAX_SEARCH_LIMIT,
        Math.max(
          1,
          Number.isFinite(limit)
            ? Math.trunc(limit ?? SEARCH_LIMIT)
            : SEARCH_LIMIT,
        ),
      );
      const matches = pool
        .sort(
          (a, b) =>
            b.score - a.score ||
            new Date(b.message.createdAt).getTime() -
              new Date(a.message.createdAt).getTime(),
        )
        .slice(0, count)
        .map((entry) => ({
          id: entry.message.id,
          role: entry.message.role,
          createdAt: iso(entry.message.createdAt),
          snippet: snippetAround(entry.text, terms),
          chars: entry.text.length,
        }));
      return { action: "search", matches };
    },
  });
};
