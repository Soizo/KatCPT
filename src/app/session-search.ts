/** Session search: a lazily built per-session text index and deterministic
 * ranking over titles, ids and message text. The selected branch (the active
 * head chain) ranks above messages on abandoned branches. */

import { isCommandMessage } from "./command-message";
import { repositoryMessages } from "./compact";
import type { SessionRepository } from "./user-data-schema";
import { readSessionMeta, readSessionMessages } from "./user-data";

export type SessionSearchText = {
  id: string;
  text: string;
  selected: boolean;
};

export type SessionSearchIndexEntry = {
  updatedAt?: number;
  createdAt?: number;
  title: string;
  texts: SessionSearchText[];
};

export type SessionSearchDocument = {
  id: string;
  /** The id shown/owned elsewhere; defaults to `id`. */
  exposedId?: string;
  title: string;
  updatedAt?: number;
  createdAt?: number;
  texts: readonly SessionSearchText[];
};

export type SessionSearchResult = {
  id: string;
  title: string;
  updatedAt?: number;
  createdAt?: number;
  snippet?: string;
  messageId?: string;
};

export type MatchQuality = { position: number; coverage: number };

/** Short enough to fit the sidebar's single truncated line with the match
 *  still visible: a window around the first case-insensitive match, ellipses
 *  at either cut. */
const SNIPPET_LENGTH = 30;

const normalize = (value: string) => value.trim().toLowerCase();

const messageText = (message: unknown): string => {
  const raw = message as {
    role?: unknown;
    content?: unknown;
  };
  if (raw.role !== "user" && raw.role !== "assistant") return "";
  if (!Array.isArray(raw.content)) return "";
  return raw.content
    .flatMap((part) =>
      part &&
      typeof part === "object" &&
      (part as { type?: unknown }).type === "text" &&
      typeof (part as { text?: unknown }).text === "string"
        ? [(part as { text: string }).text]
        : [],
    )
    .filter((text) => text.length > 0)
    .join("\n");
};

/** Text parts of user/assistant turns, split into the active head chain and
 * the unselected branches. Command turns, reasoning, tool parts and
 * attachments are never indexed. */
export const extractSessionTexts = (
  repository: SessionRepository,
): SessionSearchText[] => {
  const selectedIds = new Set(
    repositoryMessages(repository).map((message) => String(message.id)),
  );
  const texts: SessionSearchText[] = [];
  for (const item of repository.messages) {
    const message = item.message;
    if (isCommandMessage(message as Parameters<typeof isCommandMessage>[0]))
      continue;
    const id = String(message.id);
    const text = messageText(message);
    if (!text) continue;
    texts.push({ id, text, selected: selectedIds.has(id) });
  }
  return texts;
};

/** Case-insensitive substring quality: earlier match and denser coverage
 * (query relative to text length) rank higher. */
export const matchQuality = (
  text: string,
  query: string,
): MatchQuality | null => {
  const needle = normalize(query);
  if (!needle) return null;
  const haystack = text.toLowerCase();
  const position = haystack.indexOf(needle);
  if (position < 0) return null;
  return {
    position,
    coverage: needle.length / Math.max(1, haystack.length),
  };
};

const compareQuality = (a: MatchQuality, b: MatchQuality): number => {
  if (a.position !== b.position) return a.position - b.position;
  if (a.coverage !== b.coverage) return b.coverage - a.coverage;
  return 0;
};

const bestIn = (
  texts: readonly SessionSearchText[],
  query: string,
): SessionSearchText | undefined => {
  let best: SessionSearchText | undefined;
  let bestQuality: MatchQuality | null = null;
  for (const entry of texts) {
    const quality = matchQuality(entry.text, query);
    if (!quality) continue;
    if (!best || (bestQuality && compareQuality(quality, bestQuality) < 0)) {
      best = entry;
      bestQuality = quality;
    }
  }
  return best;
};

/** A short window around the first case-insensitive match, ellipses at either
 * cut, sized so the sidebar's truncated line still shows the match. */
export const buildSnippet = (
  text: string,
  query: string,
  maxLength = SNIPPET_LENGTH,
): string | undefined => {
  const needle = normalize(query);
  if (!needle) return undefined;
  const position = text.toLowerCase().indexOf(needle);
  if (position < 0) return undefined;
  if (text.length <= maxLength) return text;
  const half = Math.max(0, Math.floor((maxLength - needle.length) / 2));
  let start = Math.max(0, position - half);
  let end = Math.min(text.length, start + maxLength);
  if (end - start < maxLength) start = Math.max(0, end - maxLength);
  end = Math.min(text.length, start + maxLength);
  return `${start > 0 ? "…" : ""}${text.slice(start, end)}${
    end < text.length ? "…" : ""
  }`;
};

const recency = (doc: {
  updatedAt?: number;
  createdAt?: number;
}): [number, number] => [
  doc.updatedAt ?? doc.createdAt ?? 0,
  doc.createdAt ?? 0,
];

const compareRecency = (
  a: { updatedAt?: number; createdAt?: number },
  b: { updatedAt?: number; createdAt?: number },
): number => {
  const [au, ac] = recency(a);
  const [bu, bc] = recency(b);
  if (au !== bu) return bu - au;
  if (ac !== bc) return bc - ac;
  return 0;
};

/** Rank sessions for a non-empty query. Tier 0 (exposed id prefix) comes
 * first, then title matches, selected-branch matches and unselected-branch
 * matches; quality breaks ties inside a category, then recency. */
export const rankSessionSearch = (
  query: string,
  documents: readonly SessionSearchDocument[],
): SessionSearchResult[] => {
  const needle = normalize(query);
  if (!needle) return [];

  const scored = documents
    .map((doc) => {
      const exposed = (doc.exposedId ?? doc.id).toLowerCase();
      const tier = exposed.startsWith(needle) ? 0 : 1;
      const titleQuality = matchQuality(doc.title, needle);
      const selectedText = bestIn(
        doc.texts.filter((text) => text.selected),
        needle,
      );
      const unselectedText = bestIn(
        doc.texts.filter((text) => !text.selected),
        needle,
      );
      const selectedQuality = selectedText
        ? matchQuality(selectedText.text, needle)
        : null;
      const unselectedQuality = unselectedText
        ? matchQuality(unselectedText.text, needle)
        : null;
      const messageTextEntry = selectedText ?? unselectedText;
      const category =
        titleQuality !== null
          ? 0
          : selectedQuality !== null
            ? 1
            : unselectedQuality !== null
              ? 2
              : 3;
      const quality =
        category === 0
          ? titleQuality
          : category === 1
            ? selectedQuality
            : category === 2
              ? unselectedQuality
              : null;
      const matches = tier === 0 || category !== 3;
      return {
        doc,
        tier,
        category,
        quality,
        matches,
        messageTextEntry,
      };
    })
    .filter((entry) => entry.matches);

  scored.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.category !== b.category) return a.category - b.category;
    if (a.quality && b.quality) {
      const quality = compareQuality(a.quality, b.quality);
      if (quality !== 0) return quality;
    }
    const recent = compareRecency(a.doc, b.doc);
    if (recent !== 0) return recent;
    return a.doc.id.localeCompare(b.doc.id);
  });

  return scored.map(({ doc, messageTextEntry }) => {
    const result: SessionSearchResult = {
      id: doc.id,
      title: doc.title,
    };
    if (doc.updatedAt !== undefined) result.updatedAt = doc.updatedAt;
    if (doc.createdAt !== undefined) result.createdAt = doc.createdAt;
    if (messageTextEntry) {
      result.messageId = messageTextEntry.id;
      const snippet = buildSnippet(messageTextEntry.text, needle);
      if (snippet) result.snippet = snippet;
    }
    return result;
  });
};

const index = new Map<string, SessionSearchIndexEntry>();

export const clearSessionSearchIndex = () => {
  index.clear();
};

const yieldToMain = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

/** Build or refresh the cached index for the given stored session ids. Yields
 * between sessions so a large history never blocks typing. */
export const buildSessionSearchIndex = async (
  sessionIds: readonly string[],
  signal?: AbortSignal,
): Promise<Map<string, SessionSearchIndexEntry>> => {
  for (const id of sessionIds) {
    if (signal?.aborted) break;
    const meta = readSessionMeta(id);
    const updatedAt = meta?.updatedAt ?? meta?.createdAt;
    const title = meta?.title ?? "";
    const cached = index.get(id);
    if (cached && cached.updatedAt === updatedAt && cached.title === title) {
      await yieldToMain();
      continue;
    }
    const repository = await readSessionMessages(id);
    const texts = repository ? extractSessionTexts(repository) : [];
    const entry: SessionSearchIndexEntry = { updatedAt, title, texts };
    if (meta?.createdAt !== undefined) entry.createdAt = meta.createdAt;
    index.set(id, entry);
    await yieldToMain();
  }
  return index;
};
