/** Pure parser turning official Gmail MCP/gwscli JSON into card view models.
 * Kept free of React and i18n so the shapes (notably subjects/senders nested
 * inside `threads[].messages`) are unit-testable against real schema output. */

import type { GmailAction } from "./gmail";

export type AttachmentSummary = { filename: string; mimeType?: string };

export type MessageSummary = {
  id: string;
  subject: string;
  sender: string;
  to: string[];
  cc: string[];
  date: string;
  body: string;
  snippet: string;
  attachments: AttachmentSummary[];
  attachmentCount: number;
  unread: boolean;
  labelIds: string[];
  viewUrl?: string;
};

export type ThreadSummary = {
  id: string;
  subject: string;
  sender: string;
  snippet: string;
  date: string;
  unread: boolean;
  hasAttachments: boolean;
  messageCount?: number;
  viewUrl?: string;
};

export type DraftSummary = {
  id: string;
  subject: string;
  to: string[];
  date: string;
  body: string;
  viewUrl?: string;
};

export type LabelSummary = {
  labelId: string;
  name: string;
  unread?: number;
  total?: number;
};

export type FilterSummary = { id: string; criteria: string; action: string };

export type GmailCardModel =
  | {
      kind: "threads";
      items: ThreadSummary[];
      nextPageToken?: string;
      truncated?: boolean;
    }
  | { kind: "thread"; items: MessageSummary[]; viewUrl?: string }
  | { kind: "message"; item: MessageSummary }
  | { kind: "labels"; items: LabelSummary[] }
  | { kind: "drafts"; items: DraftSummary[]; nextPageToken?: string }
  | { kind: "draft"; item: DraftSummary }
  | { kind: "filters"; items: FilterSummary[] }
  | { kind: "raw"; text: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const str = (value: unknown): string =>
  typeof value === "string" ? value : "";

const strArray = (value: unknown): string[] => {
  if (Array.isArray(value))
    return value.filter(
      (v): v is string => typeof v === "string" && v.length > 0,
    );
  return typeof value === "string" && value ? [value] : [];
};

const num = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

/** Only mail.google.com links may render as a trusted "Open in Gmail" button. */
export const gmailViewUrl = (
  raw: unknown,
  fallbackId?: string,
): string | undefined => {
  if (typeof raw === "string" && raw.startsWith("https://")) {
    try {
      const url = new URL(raw);
      if (url.protocol === "https:" && url.hostname === "mail.google.com") {
        return url.toString();
      }
    } catch {
      // Fall through to thread id fallback.
    }
  }
  if (fallbackId && /^[A-Za-z0-9_-]{1,256}$/.test(fallbackId)) {
    return `https://mail.google.com/mail/u/0/#all/${fallbackId}`;
  }
  return undefined;
};

/** Compact `YYYY-MM-DD HH:mm` slice from RFC 3339 timestamps; deterministic. */
export const shortMailDate = (value: string): string => {
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(value.trim());
  return match ? `${match[1]} ${match[2]}` : value.slice(0, 16);
};

const senderOf = (rec: Record<string, unknown> | undefined): string => {
  if (!rec) return "";
  const email = str(rec.sender).trim();
  if (!email) return "";
  if (Array.isArray(rec.addressDisplayNames)) {
    const match = rec.addressDisplayNames
      .filter(isRecord)
      .find(
        (entry) =>
          str(entry.emailAddress).toLowerCase() === email.toLowerCase() &&
          str(entry.displayName).trim(),
      );
    if (match) return `${str(match.displayName).trim()} <${email}>`;
  }
  return email;
};

const snippetOf = (rec: Record<string, unknown>): string =>
  str(rec.snippet).replace(/\s+/g, " ").trim() ||
  str(rec.plaintextBody).replace(/\s+/g, " ").trim().slice(0, 160);

const parseMessage = (raw: Record<string, unknown>): MessageSummary => {
  const labelIds = strArray(raw.labelIds);
  const attachments: AttachmentSummary[] = Array.isArray(raw.attachments)
    ? raw.attachments.filter(isRecord).map((a) => ({
        filename: str(a.filename).trim(),
        ...(str(a.mimeType) ? { mimeType: str(a.mimeType) } : {}),
      }))
    : [];
  const attachmentIds = strArray(raw.attachmentIds);
  const snippet = str(raw.snippet).replace(/\s+/g, " ").trim();
  return {
    id: str(raw.id),
    subject: str(raw.subject).trim(),
    sender: senderOf(raw),
    to: strArray(raw.toRecipients),
    cc: strArray(raw.ccRecipients),
    date: str(raw.date),
    body: str(raw.plaintextBody).trim() || snippet,
    snippet,
    attachments,
    attachmentCount: Math.max(attachments.length, attachmentIds.length),
    unread: labelIds.includes("UNREAD"),
    labelIds,
    viewUrl: gmailViewUrl(raw.viewUrl),
  };
};

const latestRecord = (
  records: Record<string, unknown>[],
): Record<string, unknown> | undefined => {
  if (records.length === 0) return undefined;
  let best = records[0];
  let bestTime = Number.NaN;
  for (const rec of records) {
    const time = Date.parse(str(rec.date));
    if (Number.isNaN(time)) continue;
    if (Number.isNaN(bestTime) || time >= bestTime) {
      bestTime = time;
      best = rec;
    }
  }
  return best;
};

const parseThread = (raw: Record<string, unknown>): ThreadSummary => {
  const messages = Array.isArray(raw.messages)
    ? raw.messages.filter(isRecord)
    : [];
  const latest = latestRecord(messages);
  const firstSubject =
    messages.map((m) => str(m.subject).trim()).find(Boolean) ?? "";
  const id = str(raw.id);
  const parsedMessages = messages.map(parseMessage);
  const rootLabels = strArray(raw.labelIds);
  return {
    id,
    subject:
      str(raw.subject).trim() || str(latest?.subject).trim() || firstSubject,
    sender: senderOf(raw) || senderOf(latest),
    snippet:
      str(raw.snippet).replace(/\s+/g, " ").trim() ||
      (latest ? snippetOf(latest) : ""),
    date: str(latest?.date) || str(raw.date),
    unread:
      rootLabels.includes("UNREAD") || parsedMessages.some((m) => m.unread),
    hasAttachments: parsedMessages.some((m) => m.attachmentCount > 0),
    ...(num(raw.messageCount) !== undefined
      ? { messageCount: num(raw.messageCount) }
      : {}),
    viewUrl: gmailViewUrl(raw.viewUrl, id),
  };
};

const parseDraft = (raw: Record<string, unknown>): DraftSummary => {
  const id = str(raw.id);
  return {
    id,
    subject: str(raw.subject).trim(),
    to: strArray(raw.toRecipients),
    date: str(raw.date),
    body:
      str(raw.plaintextBody).trim() ||
      str(raw.snippet).replace(/\s+/g, " ").trim(),
    viewUrl: gmailViewUrl(raw.viewUrl, str(raw.messageId) || undefined),
  };
};

const formatFilterValue = (value: unknown): string => {
  if (value === null || value === undefined || value === "") return "";
  if (Array.isArray(value)) {
    return value.map(formatFilterValue).filter(Boolean).join(", ");
  }
  if (isRecord(value)) {
    return Object.entries(value)
      .map(([key, val]) => {
        const formatted = formatFilterValue(val);
        return formatted ? `${key}=${formatted}` : "";
      })
      .filter(Boolean)
      .join(", ");
  }
  return String(value);
};

const summarizeRecord = (value: unknown): string => {
  if (!isRecord(value)) return formatFilterValue(value);
  return Object.entries(value)
    .map(([key, val]) => {
      const formatted = formatFilterValue(val);
      return formatted ? `${key}: ${formatted}` : "";
    })
    .filter(Boolean)
    .join(" · ");
};

export const parseGmailCardModel = (
  action: GmailAction,
  input: unknown,
): GmailCardModel => {
  let data = input;
  if (typeof input === "string") {
    try {
      data = JSON.parse(input);
    } catch {
      return { kind: "raw", text: input };
    }
  }
  if (data === null || data === undefined) return { kind: "raw", text: "" };
  if (!isRecord(data)) {
    return { kind: "raw", text: JSON.stringify(data, null, 2) };
  }

  const nextPageToken = str(data.nextPageToken) || undefined;
  const truncated = data.truncated === true ? true : undefined;

  switch (action) {
    case "search_threads": {
      const items = Array.isArray(data.threads)
        ? data.threads.filter(isRecord).map(parseThread)
        : [];
      return { kind: "threads", items, nextPageToken, truncated };
    }
    case "get_thread": {
      const items = Array.isArray(data.messages)
        ? data.messages.filter(isRecord).map(parseMessage)
        : [];
      const viewUrl = gmailViewUrl(data.viewUrl, str(data.id) || undefined);
      return { kind: "thread", items, viewUrl };
    }
    case "get_message":
      return { kind: "message", item: parseMessage(data) };
    case "list_labels": {
      const items = Array.isArray(data.labels)
        ? data.labels
            .filter(isRecord)
            .map((label) => {
              const unread = num(label.messagesUnread);
              const total = num(label.messagesTotal);
              return {
                labelId: str(label.labelId) || str(label.id),
                name: str(label.name).trim(),
                ...(unread !== undefined ? { unread } : {}),
                ...(total !== undefined ? { total } : {}),
              };
            })
            .filter((label) => label.name)
        : [];
      return { kind: "labels", items };
    }
    case "list_drafts": {
      const items = Array.isArray(data.drafts)
        ? data.drafts.filter(isRecord).map(parseDraft)
        : [];
      return { kind: "drafts", items, nextPageToken };
    }
    case "get_draft":
      return { kind: "draft", item: parseDraft(data) };
    case "list_filters": {
      const items = Array.isArray(data.filters)
        ? data.filters.filter(isRecord).map((filter) => ({
            id: str(filter.id),
            criteria: summarizeRecord(filter.criteria) || "—",
            action: summarizeRecord(filter.action) || "—",
          }))
        : [];
      return { kind: "filters", items };
    }
  }
};
