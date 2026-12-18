/** Model-facing recall over the hidden parts of the open conversation.
 * Compaction keeps a summary on the wire and the attachment diet replaces
 * older media with placeholders, so the model needs a deliberate way back to
 * content it can no longer see. Content still in the current context stays
 * out: the model already has it.
 *
 * Three actions, progressive disclosure (index first, full text last):
 * - search: words and/or a date range, ranked compact index rows carrying the
 *   first match offset so read can jump straight to it;
 * - timeline: chronological browsing without words — around an anchor
 *   (message id or local time), a date range, or the first/last entries;
 * - read: one entry in bounded chunks from a character offset.
 *
 * The index is a diet, not a dump: reasoning never rides, tool calls keep only
 * a name, an args summary and the result's kind and size, and recall's own past
 * calls are excluded so results never nest inside results. */

import type { ThreadMessage } from "@assistant-ui/react";
import { jsonSchema, tool } from "ai";
import { isCommandMessage } from "./command-message";
import { isCompactionCheckpoint } from "./compact";
import { fullMediaMessageIds } from "./history-diet";
import i18n from "./i18n";

export type RecallArgs = {
  action: "search" | "timeline" | "read";
  /** Words to find (search). Every term must appear; whole words first. */
  query?: string;
  /** Restrict to one role (search/timeline). */
  role?: "user" | "assistant";
  /** Local time bounds, inclusive: YYYY-MM-DD or YYYY-MM-DDTHH:mm. */
  dateStart?: string;
  dateEnd?: string;
  /** Rows per page (search/timeline) or characters per chunk (read). */
  limit?: number;
  /** 0-based result page (search/timeline). */
  page?: number;
  /** Search ranking; timeline is always chronological. */
  orderBy?: "relevance" | "date_desc" | "date_asc";
  /** Timeline center: a message id or a local YYYY-MM-DD[THH:mm] time. */
  anchor?: string;
  depthBefore?: number;
  depthAfter?: number;
  /** Timeline shortcut: the first or last entries. */
  position?: "first" | "last";
  /** Read target. */
  id?: string;
  /** Read character offset (default 0). */
  offset?: number;
};

export type RecallRow = {
  id: string;
  role: string;
  /** ISO instant; localTime is the same moment in the user's zone. */
  createdAt: string;
  localTime: string;
  /** Full recallable text length, for read budgeting. */
  chars: number;
  snippet: string;
  /** First query match in the text; pass to read's offset (search only). */
  matchOffset?: number;
};

export type RecallResult =
  | {
      action: "search";
      matches: RecallRow[];
      total: number;
      error?: undefined;
    }
  | {
      action: "timeline";
      entries: RecallRow[];
      total: number;
      error?: undefined;
    }
  | {
      action: "read";
      id: string;
      role: string;
      createdAt: string;
      localTime: string;
      offset: number;
      chars: number;
      content: string;
      nextOffset?: number;
      error?: undefined;
    }
  | { error: string };

const SEARCH_LIMIT = 6;
const MAX_SEARCH_LIMIT = 50;
const TIMELINE_LIMIT = 10;
const MAX_DEPTH = 20;
const READ_LIMIT = 2_000;
const MAX_READ_LIMIT = 4_000;
const MIN_READ_LIMIT = 200;
const SNIPPET_BEFORE = 80;
const SNIPPET_AFTER = 120;
const ARGS_SUMMARY = 120;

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

const pad = (value: number): string => String(value).padStart(2, "0");

/** The user's local wall clock, the zone date filters and anchors speak. */
const localTime = (value: Date): string => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

type DateBound = { ok: true; time: number } | { ok: false };

/** Date-only bounds span the whole local day; minute bounds are exact. */
const parseBound = (value: string, end: boolean): DateBound => {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const minute = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  const match = day ?? minute;
  if (!match) return { ok: false };
  const [, y, m, d] = match;
  const date = minute
    ? new Date(
        +y!,
        +m! - 1,
        +d!,
        +minute[4]!,
        +minute[5]!,
        end ? 59 : 0,
        end ? 999 : 0,
      )
    : new Date(
        +y!,
        +m! - 1,
        +d!,
        end ? 23 : 0,
        end ? 59 : 0,
        end ? 59 : 0,
        end ? 999 : 0,
      );
  const time = date.getTime();
  // new Date rolls invalid fields over (month 13, day 45, hour 24); a bound
  // that moved is not the bound the model asked for.
  if (
    Number.isNaN(time) ||
    date.getFullYear() !== +y! ||
    date.getMonth() !== +m! - 1 ||
    date.getDate() !== +d! ||
    (minute &&
      (date.getHours() !== +minute[4]! || date.getMinutes() !== +minute[5]!))
  )
    return { ok: false };
  return { ok: true, time };
};

type Attachment = NonNullable<ThreadMessage["attachments"]>[number];

const attachmentText = (attachment: Attachment): string => {
  const text = attachment.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
  const name = attachment.name ?? "file";
  return text ? `[attachment ${name}]\n${text}` : `[attachment ${name}]`;
};

/** A tool call as a compact line: name, bounded args, and the result's kind
 * and size — never the payload. Recall's own calls are dropped entirely so a
 * result can never contain an earlier result. */
const toolLine = (part: {
  toolName: string;
  args: unknown;
  result?: unknown;
  isError?: boolean;
}): string | undefined => {
  if (part.toolName === "recall") return undefined;
  const args = safeJson(part.args).replace(/\s+/g, " ").trim();
  const summary =
    args.length > ARGS_SUMMARY ? `${args.slice(0, ARGS_SUMMARY)}…` : args;
  if (part.result === undefined) return `[tool ${part.toolName}] ${summary}`;
  const result = safeJson(part.result);
  const kind = part.isError ? "error" : "result";
  return `[tool ${part.toolName}] ${summary}\n[${kind}: ${result.length} chars]`;
};

/** One message as the model can read it back: text, bounded tool lines and
 * text attachments. Reasoning never rides; images and binaries stay labels. */
export const recallText = (message: ThreadMessage): string => {
  const blocks: string[] = [];
  for (const part of message.content) {
    if (part.type === "text") blocks.push(part.text);
    else if (part.type === "tool-call") {
      const line = toolLine(part);
      if (line !== undefined) blocks.push(line);
    } else if (part.type === "image") blocks.push("[image]");
    else if (part.type === "file")
      blocks.push(`[file ${part.filename ?? part.mimeType}]`);
    else if (part.type === "data") blocks.push(`[data ${part.name}]`);
    else if (part.type !== "reasoning") blocks.push(`[${part.type}]`);
  }
  for (const attachment of message.attachments ?? [])
    blocks.push(attachmentText(attachment));
  return blocks.join("\n\n");
};

const attachmentsText = (attachments: readonly Attachment[]): string =>
  attachments.map(attachmentText).join("\n\n");

type RecallScope = "compacted" | "expired-attachments";

type RecallEntry = {
  message: ThreadMessage;
  text: string;
  lower: string;
  scope: RecallScope;
  time: number;
};

type RecallIndex = {
  entries: RecallEntry[];
  byId: Map<string, RecallEntry>;
};

const newestCheckpointIndex = (messages: readonly ThreadMessage[]): number => {
  for (let index = messages.length - 1; index >= 0; index--) {
    if (isCompactionCheckpoint(messages[index])) return index;
  }
  return -1;
};

/** Only two kinds of content are recallable:
 * 1. messages before the newest compaction checkpoint (dropped from the model
 *    history and represented only by the summary);
 * 2. on post-checkpoint user turns outside the full-media window, attachments
 *    the diet replaced with placeholders and that are not pinned.
 * Everything else is still in the model's context and stays out. */
const searchable = (
  messages: readonly ThreadMessage[],
  pinned?: ReadonlySet<string>,
): RecallIndex => {
  const checkpoint = newestCheckpointIndex(messages);
  const sinceCheckpoint = messages.slice(checkpoint >= 0 ? checkpoint : 0);
  const fullMediaIds = fullMediaMessageIds(sinceCheckpoint);
  const entries: RecallEntry[] = [];
  messages.forEach((message, index) => {
    if (message.role !== "user" && message.role !== "assistant") return;
    if (isCommandMessage(message) || isCompactionCheckpoint(message)) return;
    const time = new Date(message.createdAt).getTime();
    if (checkpoint >= 0 && index < checkpoint) {
      const text = recallText(message);
      entries.push({
        message,
        text,
        lower: text.toLowerCase(),
        scope: "compacted",
        time,
      });
      return;
    }
    if (message.role !== "user" || fullMediaIds.has(message.id)) return;
    const expired = (message.attachments ?? []).filter((attachment) => {
      const id = typeof attachment.id === "string" ? attachment.id : "";
      if (id !== "" && pinned?.has(id)) return false;
      return (attachment.content ?? []).some(
        (part) =>
          part.type === "image" || part.type === "file" || part.type === "text",
      );
    });
    if (expired.length === 0) return;
    const text = attachmentsText(expired);
    if (!text) return;
    entries.push({
      message,
      text,
      lower: text.toLowerCase(),
      scope: "expired-attachments",
      time,
    });
  });
  return {
    entries,
    byId: new Map(entries.map((entry) => [entry.message.id, entry])),
  };
};

const CJK =
  /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whole-word occurrences; CJK and punctuation-boundary-less scripts have no
 * word boundaries, so they match as substrings by nature. */
const wholeWordRegex = (term: string): RegExp =>
  new RegExp(
    `(?<![\\p{L}\\p{N}_])${escapeRegex(term)}(?![\\p{L}\\p{N}_])`,
    "gu",
  );

const countMatches = (lower: string, regex: RegExp): number => {
  let hits = 0;
  regex.lastIndex = 0;
  // The pattern always consumes the term, so exec cannot stall on a
  // zero-length match.
  while (regex.exec(lower) !== null) hits++;
  return hits;
};

const countSubstring = (lower: string, term: string): number => {
  let hits = 0;
  let at = lower.indexOf(term);
  while (at !== -1) {
    hits++;
    at = lower.indexOf(term, at + term.length);
  }
  return hits;
};

type TermMatcher = {
  term: string;
  count: (lower: string) => number;
  first: (lower: string) => number;
};

/** claude-mem's rule: whole words first; a term falls back to substring only
 * when nothing in the corpus matches it as a whole word. CJK always substring. */
const buildMatchers = (
  terms: readonly string[],
  entries: readonly RecallEntry[],
): TermMatcher[] =>
  terms.map((term) => {
    if (CJK.test(term)) {
      return {
        term,
        count: (lower) => countSubstring(lower, term),
        first: (lower) => lower.indexOf(term),
      };
    }
    const regex = wholeWordRegex(term);
    const anyWhole = entries.some((entry) => regex.test(entry.lower));
    regex.lastIndex = 0;
    if (anyWhole) {
      return {
        term,
        count: (lower) => {
          regex.lastIndex = 0;
          return countMatches(lower, regex);
        },
        first: (lower) => {
          regex.lastIndex = 0;
          const match = regex.exec(lower);
          return match ? match.index : -1;
        },
      };
    }
    return {
      term,
      count: (lower) => countSubstring(lower, term),
      first: (lower) => lower.indexOf(term),
    };
  });

const snippetAround = (text: string, at: number): string => {
  const start = Math.max(0, at - SNIPPET_BEFORE);
  const end = Math.min(text.length, at + SNIPPET_AFTER);
  const body = text.slice(start, end).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "…" : ""}${body}${end < text.length ? "…" : ""}`;
};

const row = (
  entry: RecallEntry,
  at: number,
  matchOffset?: number,
): RecallRow => ({
  id: entry.message.id,
  role: entry.message.role,
  createdAt: iso(entry.message.createdAt),
  localTime: localTime(entry.message.createdAt),
  chars: entry.text.length,
  snippet: snippetAround(entry.text, at),
  ...(matchOffset !== undefined && matchOffset >= 0 ? { matchOffset } : {}),
});

const intOr = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.trunc(value)
    : fallback;

const inBounds = (
  entry: RecallEntry,
  start?: DateBound,
  end?: DateBound,
): boolean =>
  (!start || (start.ok && entry.time >= start.time)) &&
  (!end || (end.ok && entry.time <= end.time));

export const recallTool = (
  messages: readonly ThreadMessage[],
  pinned?: ReadonlySet<string>,
) => {
  let index: RecallIndex | undefined;
  const entries = () => (index ??= searchable(messages, pinned));

  return tool({
    description: i18n.t("recall.toolDescription"),
    inputSchema: jsonSchema<RecallArgs>({
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["search", "timeline", "read"],
          description:
            "search finds entries by words and/or dates; timeline browses chronologically; read returns one entry's text.",
        },
        query: {
          type: "string",
          description:
            "Words to find (search). Every term must appear; whole words match first, substring as fallback.",
        },
        role: {
          type: "string",
          enum: ["user", "assistant"],
          description: "Restrict to one role (search/timeline).",
        },
        dateStart: {
          type: "string",
          description:
            "Local inclusive lower bound: YYYY-MM-DD (whole day) or YYYY-MM-DDTHH:mm.",
        },
        dateEnd: {
          type: "string",
          description:
            "Local inclusive upper bound: YYYY-MM-DD (whole day) or YYYY-MM-DDTHH:mm.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          description: `Rows per page (search default ${SEARCH_LIMIT}, timeline default ${TIMELINE_LIMIT}, max ${MAX_SEARCH_LIMIT}) or characters per read chunk (default ${READ_LIMIT}, max ${MAX_READ_LIMIT}).`,
        },
        page: {
          type: "integer",
          minimum: 0,
          description: "0-based result page for search/timeline.",
        },
        orderBy: {
          type: "string",
          enum: ["relevance", "date_desc", "date_asc"],
          description:
            "Search ranking; default relevance. Timeline is chronological.",
        },
        anchor: {
          type: "string",
          description:
            "Timeline center: a message id from search, or a local YYYY-MM-DD[THH:mm] time.",
        },
        depthBefore: {
          type: "integer",
          minimum: 0,
          maximum: MAX_DEPTH,
          description: `Entries before the anchor (default 3, max ${MAX_DEPTH}).`,
        },
        depthAfter: {
          type: "integer",
          minimum: 0,
          maximum: MAX_DEPTH,
          description: `Entries after the anchor (default 3, max ${MAX_DEPTH}).`,
        },
        position: {
          type: "string",
          enum: ["first", "last"],
          description: "Timeline shortcut: the first or last entries.",
        },
        id: {
          type: "string",
          description: "Message id to read (from search/timeline rows).",
        },
        offset: {
          type: "integer",
          minimum: 0,
          description:
            "Read character offset; pass a row's matchOffset to jump to the match.",
        },
      },
      required: ["action"],
    }),
    execute: (args): RecallResult => {
      const { action } = args;

      if (action === "read") {
        const wanted = args.id?.trim();
        if (!wanted) return { error: "action=read needs a message id." };
        const entry = entries().byId.get(wanted);
        if (!entry) {
          if (messages.some((message) => message.id === wanted))
            return { error: i18n.t("recall.inContext", { id: wanted }) };
          return { error: `No message with id ${wanted}.` };
        }
        const text = entry.text;
        const start = Math.max(0, Math.min(text.length, intOr(args.offset, 0)));
        const take = Math.max(
          MIN_READ_LIMIT,
          Math.min(MAX_READ_LIMIT, intOr(args.limit, READ_LIMIT)),
        );
        const end = Math.min(text.length, start + take);
        return {
          action: "read",
          id: entry.message.id,
          role: entry.message.role,
          createdAt: iso(entry.message.createdAt),
          localTime: localTime(entry.message.createdAt),
          offset: start,
          chars: text.length,
          content: text.slice(start, end),
          ...(end < text.length ? { nextOffset: end } : {}),
        };
      }

      // Shared filters for search and timeline.
      const start =
        args.dateStart !== undefined
          ? parseBound(args.dateStart.trim(), false)
          : undefined;
      const end =
        args.dateEnd !== undefined
          ? parseBound(args.dateEnd.trim(), true)
          : undefined;
      if (start && !start.ok)
        return {
          error: `Invalid dateStart "${args.dateStart}"; use YYYY-MM-DD or YYYY-MM-DDTHH:mm.`,
        };
      if (end && !end.ok)
        return {
          error: `Invalid dateEnd "${args.dateEnd}"; use YYYY-MM-DD or YYYY-MM-DDTHH:mm.`,
        };
      const filtered = entries().entries.filter(
        (entry) =>
          (!args.role || entry.message.role === args.role) &&
          inBounds(entry, start, end),
      );

      if (action === "timeline") {
        const limit = Math.max(
          1,
          Math.min(MAX_SEARCH_LIMIT, intOr(args.limit, TIMELINE_LIMIT)),
        );
        let window: RecallEntry[];
        if (args.position === "first" || args.position === "last") {
          window =
            args.position === "first"
              ? filtered.slice(0, limit)
              : filtered.slice(-limit);
        } else if (args.anchor !== undefined && args.anchor.trim() !== "") {
          const anchor = args.anchor.trim();
          const byId = filtered.findIndex(
            (entry) => entry.message.id === anchor,
          );
          let center = byId;
          if (center === -1) {
            const bound = parseBound(anchor, false);
            if (!bound.ok)
              return {
                error: `Invalid anchor "${anchor}"; use a message id or YYYY-MM-DD[THH:mm].`,
              };
            center = filtered.findIndex((entry) => entry.time >= bound.time);
            if (center === -1) center = filtered.length - 1;
          }
          if (center === -1)
            return { action: "timeline", entries: [], total: 0 };
          const before = Math.max(
            0,
            Math.min(MAX_DEPTH, intOr(args.depthBefore, 3)),
          );
          const after = Math.max(
            0,
            Math.min(MAX_DEPTH, intOr(args.depthAfter, 3)),
          );
          window = filtered.slice(
            Math.max(0, center - before),
            Math.min(filtered.length, center + after + 1),
          );
        } else if (start || end) {
          const page = Math.max(0, intOr(args.page, 0));
          window = filtered.slice(page * limit, page * limit + limit);
        } else {
          return {
            error:
              "action=timeline needs position=first|last, an anchor, or a date range.",
          };
        }
        return {
          action: "timeline",
          entries: window.map((entry) => row(entry, 0)),
          total: filtered.length,
        };
      }

      // search: words and/or dates.
      const terms = (args.query ?? "")
        .toLowerCase()
        .split(/\s+/)
        .filter((term) => term.length > 0);
      if (terms.length === 0 && !start && !end)
        return {
          error:
            "action=search needs a query or a date range; use timeline to browse without words.",
        };

      const matchers = buildMatchers(terms, filtered);
      const scored = filtered.flatMap((entry) => {
        // A date-only search browses: every filtered entry is a row.
        if (matchers.length === 0)
          return [{ entry, score: 0, distinct: 0, first: -1 }];
        let hits = 0;
        let distinct = 0;
        let first = -1;
        for (const matcher of matchers) {
          const count = matcher.count(entry.lower);
          if (count > 0) {
            distinct++;
            hits += count;
            const at = matcher.first(entry.lower);
            if (at !== -1 && (first === -1 || at < first)) first = at;
          }
        }
        if (hits === 0) return [];
        // Mild length normalization so a long turn does not outrank a short
        // one on raw hit count alone.
        const score = hits / (1 + entry.text.length / 2000);
        return [{ entry, score, distinct, first }];
      });
      const allTerms = scored.filter((item) => item.distinct === terms.length);
      const pool = allTerms.length > 0 ? allTerms : scored;
      const orderBy = args.orderBy ?? "relevance";
      pool.sort((a, b) => {
        if (orderBy === "date_desc") return b.entry.time - a.entry.time;
        if (orderBy === "date_asc") return a.entry.time - b.entry.time;
        return (
          b.distinct - a.distinct ||
          b.score - a.score ||
          b.entry.time - a.entry.time
        );
      });
      const limit = Math.max(
        1,
        Math.min(MAX_SEARCH_LIMIT, intOr(args.limit, SEARCH_LIMIT)),
      );
      const page = Math.max(0, intOr(args.page, 0));
      const slice = pool.slice(page * limit, page * limit + limit);
      return {
        action: "search",
        matches: slice.map((item) =>
          row(
            item.entry,
            item.first >= 0 ? item.first : 0,
            terms.length > 0 ? item.first : undefined,
          ),
        ),
        total: pool.length,
      };
    },
  });
};
