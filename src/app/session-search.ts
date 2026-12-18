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
  /** Match tier: 0 exact, 1 punctuation-normalized, 2 markdown-stripped,
   *  3 punctuation-stripped. Prefix and title matches report 0. */
  tier: MatchTier;
};

export type MatchQuality = { position: number; coverage: number };
export type MatchTier = 0 | 1 | 2 | 3;

/** Short enough to fit the sidebar's single truncated line with the match
 *  still visible: a window around the first case-insensitive match, ellipses
 *  at either cut. */
const SNIPPET_LENGTH = 30;

const normalize = (value: string) => value.trim().toLowerCase();

const QUOTE_REPLACEMENTS: Record<string, string> = {
  "\u2018": "'",
  "\u2019": "'",
  "\u201A": "'",
  "\u201B": "'",
  "\u201C": '"',
  "\u201D": '"',
  "\u201E": '"',
  "\u201F": '"',
  "\u2032": "'",
  "\u2033": '"',
};

const TYPOGRAPHIC_QUOTES =
  /[\u2018\u2019\u201A\u201B\u201C\u201D\u201E\u201F\u2032\u2033]/g;

/** NFKC-fold full-width forms and map curly/typographic quotes to ASCII.
 *  Callers lowercase when matching. */
export const normalizePunctuation = (text: string): string =>
  text
    .replace(TYPOGRAPHIC_QUOTES, (char) => QUOTE_REPLACEMENTS[char] ?? char)
    .normalize("NFKC");

/** Remove Unicode punctuation and symbol characters, keeping letters, digits
 *  and whitespace. */
export const stripPunctuation = (text: string): string =>
  text.replace(/[\p{P}\p{S}]/gu, "");

/** Lightweight markdown stripper: drops formatting markers and link targets
 *  while preserving prose words and punctuation. */
export const stripMarkdown = (text: string): string =>
  text
    .replace(/^[ \t]*(?:```|~~~)[^\n]*$/gm, "")
    .replace(
      /^[ \t]*(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/gm,
      "",
    )
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/`/g, "")
    .replace(/^[ \t]*(?:>[ \t]*)+/gm, "")
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]*(?:[-+*]|\d+[.)])[ \t]+/gm, "")
    .replace(/[*_]/g, "");

type QueryMatcher = {
  raw: string;
  normalized: string;
  markdown: string;
  bare: string;
};

const createQueryMatcher = (query: string): QueryMatcher => {
  const trimmed = query.trim();
  return {
    raw: trimmed.toLowerCase(),
    normalized: normalizePunctuation(trimmed).trim().toLowerCase(),
    markdown: stripMarkdown(trimmed).trim().toLowerCase(),
    bare: stripPunctuation(trimmed).trim().toLowerCase(),
  };
};

const findQuality = (haystack: string, needle: string): MatchQuality | null => {
  if (!needle) return null;
  const position = haystack.indexOf(needle);
  if (position < 0) return null;
  return {
    position,
    coverage: needle.length / Math.max(1, haystack.length),
  };
};

const matchText = (
  text: string,
  matcher: QueryMatcher,
): { tier: MatchTier; quality: MatchQuality } | null => {
  if (!matcher.raw) return null;
  const rawQuality = findQuality(text.toLowerCase(), matcher.raw);
  if (rawQuality) return { tier: 0, quality: rawQuality };

  if (matcher.normalized) {
    const quality = findQuality(
      normalizePunctuation(text).toLowerCase(),
      matcher.normalized,
    );
    if (quality) return { tier: 1, quality };
  }
  if (matcher.markdown) {
    const quality = findQuality(
      stripMarkdown(text).toLowerCase(),
      matcher.markdown,
    );
    if (quality) return { tier: 2, quality };
  }
  if (matcher.bare) {
    const quality = findQuality(
      stripPunctuation(text).toLowerCase(),
      matcher.bare,
    );
    if (quality) return { tier: 3, quality };
  }
  return null;
};

/** Best (lowest) matching tier: raw substring, punctuation-normalized,
 *  markdown-stripped, or punctuation-stripped. */
export const matchTier = (text: string, query: string): MatchTier | null =>
  matchText(text, createQueryMatcher(query))?.tier ?? null;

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
  return findQuality(text.toLowerCase(), needle);
};

const compareQuality = (a: MatchQuality, b: MatchQuality): number => {
  if (a.position !== b.position) return a.position - b.position;
  if (a.coverage !== b.coverage) return b.coverage - a.coverage;
  return 0;
};

type BestMatch = {
  entry: SessionSearchText;
  tier: MatchTier;
  quality: MatchQuality;
};

const bestIn = (
  texts: readonly SessionSearchText[],
  matcher: QueryMatcher,
): BestMatch | undefined => {
  let best: BestMatch | undefined;
  for (const entry of texts) {
    const match = matchText(entry.text, matcher);
    if (!match) continue;
    if (
      !best ||
      match.tier < best.tier ||
      (match.tier === best.tier &&
        compareQuality(match.quality, best.quality) < 0)
    ) {
      best = { entry, ...match };
    }
  }
  return best;
};

type MappedText = { value: string; offsets: number[] };

const mapCharacters = (
  text: string,
  transform: (char: string) => string,
): MappedText => {
  let value = "";
  const offsets: number[] = [];
  let rawOffset = 0;
  for (const char of text) {
    const mapped = transform(char);
    value += mapped;
    for (let index = 0; index < mapped.length; index++) {
      offsets.push(rawOffset);
    }
    rawOffset += char.length;
  }
  return { value, offsets };
};

/** Map each character of a deletion-only transformation back to its source
 *  offset in the raw text. */
const mapSubsequenceOffsets = (raw: string, transformed: string): number[] => {
  const offsets: number[] = [];
  let rawIndex = 0;
  for (let index = 0; index < transformed.length; index++) {
    const wanted = transformed[index];
    while (rawIndex < raw.length && raw[rawIndex] !== wanted) rawIndex++;
    offsets.push(Math.min(rawIndex, Math.max(0, raw.length - 1)));
    if (rawIndex < raw.length) rawIndex++;
  }
  return offsets;
};

const sliceSnippet = (
  text: string,
  position: number,
  matchLength: number,
  maxLength: number,
): string => {
  if (text.length <= maxLength) return text;
  const half = Math.max(
    0,
    Math.floor((maxLength - Math.min(matchLength, maxLength)) / 2),
  );
  let start = Math.max(0, position - half);
  let end = Math.min(text.length, start + maxLength);
  if (end - start < maxLength) start = Math.max(0, end - maxLength);
  end = Math.min(text.length, start + maxLength);
  return `${start > 0 ? "…" : ""}${text.slice(start, end)}${
    end < text.length ? "…" : ""
  }`;
};

/** A short window around the first match, ellipses at either cut, sized so
 * the sidebar's truncated line still shows the match. Exact matches keep the
 * raw window; loose tiers map the transformed match back to raw text. */
export const buildSnippet = (
  text: string,
  query: string,
  maxLength = SNIPPET_LENGTH,
): string | undefined => {
  const matcher = createQueryMatcher(query);
  if (!matcher.raw) return undefined;
  const exactPosition = text.toLowerCase().indexOf(matcher.raw);
  if (exactPosition >= 0) {
    return sliceSnippet(text, exactPosition, matcher.raw.length, maxLength);
  }

  const match = matchText(text, matcher);
  if (!match) return undefined;

  let mapped: MappedText | undefined;
  let transformedNeedle = "";
  if (match.tier === 1) {
    mapped = mapCharacters(text, normalizePunctuation);
    transformedNeedle = matcher.normalized;
  } else if (match.tier === 2) {
    const stripped = stripMarkdown(text);
    mapped = {
      value: stripped,
      offsets: mapSubsequenceOffsets(text, stripped),
    };
    transformedNeedle = matcher.markdown;
  } else if (match.tier === 3) {
    const stripped = stripPunctuation(text);
    mapped = {
      value: stripped,
      offsets: mapSubsequenceOffsets(text, stripped),
    };
    transformedNeedle = matcher.bare;
  }

  if (mapped && transformedNeedle) {
    const transformedPosition = mapped.value
      .toLowerCase()
      .indexOf(transformedNeedle);
    if (transformedPosition >= 0) {
      const rawPosition = mapped.offsets[transformedPosition];
      if (rawPosition !== undefined) {
        return sliceSnippet(
          text,
          rawPosition,
          transformedNeedle.length,
          maxLength,
        );
      }
    }
  }

  const run = query.trim().match(/[\p{L}\p{N}]+/u)?.[0];
  if (run) {
    const runPosition = text.toLowerCase().indexOf(run.toLowerCase());
    if (runPosition >= 0) {
      return sliceSnippet(text, runPosition, run.length, maxLength);
    }
  }
  return undefined;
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

/** Rank sessions for a non-empty query. Exposed id-prefix matches come
 * first, then title matches, selected-branch matches and unselected-branch
 * matches; inside a category match tier, quality, recency and id break ties. */
export const rankSessionSearch = (
  query: string,
  documents: readonly SessionSearchDocument[],
): SessionSearchResult[] => {
  const matcher = createQueryMatcher(query);
  const needle = matcher.raw;
  if (!needle) return [];

  const scored = documents
    .map((doc) => {
      const exposed = (doc.exposedId ?? doc.id).toLowerCase();
      const prefixTier = exposed.startsWith(needle) ? 0 : 1;
      const titleQuality = matchQuality(doc.title, needle);
      const selectedMatch = bestIn(
        doc.texts.filter((text) => text.selected),
        matcher,
      );
      const unselectedMatch = bestIn(
        doc.texts.filter((text) => !text.selected),
        matcher,
      );
      const category =
        titleQuality !== null ? 0 : selectedMatch ? 1 : unselectedMatch ? 2 : 3;
      const messageMatch = selectedMatch ?? unselectedMatch;
      const quality =
        category === 0
          ? titleQuality
          : category === 1
            ? (selectedMatch?.quality ?? null)
            : category === 2
              ? (unselectedMatch?.quality ?? null)
              : null;
      const tier: MatchTier =
        prefixTier === 0 || category === 0 || category === 3
          ? 0
          : (messageMatch?.tier ?? 0);
      const matches = prefixTier === 0 || category !== 3;
      return {
        doc,
        prefixTier,
        category,
        tier,
        quality,
        matches,
        messageTextEntry: messageMatch?.entry,
      };
    })
    .filter((entry) => entry.matches);

  scored.sort((a, b) => {
    if (a.prefixTier !== b.prefixTier) return a.prefixTier - b.prefixTier;
    if (a.category !== b.category) return a.category - b.category;
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.quality && b.quality) {
      const quality = compareQuality(a.quality, b.quality);
      if (quality !== 0) return quality;
    }
    const recent = compareRecency(a.doc, b.doc);
    if (recent !== 0) return recent;
    return a.doc.id.localeCompare(b.doc.id);
  });

  return scored.map(({ doc, tier, messageTextEntry }) => {
    const result: SessionSearchResult = {
      id: doc.id,
      title: doc.title,
      tier,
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

export type SessionSearchIndexProgress = (
  index: ReadonlyMap<string, SessionSearchIndexEntry>,
) => void;

/** Build or refresh the cached index for the given stored session ids. Yields
 * between sessions so a large history never blocks typing; `onProgress` sees
 * the cache after each session so callers can rank partial results. */
export const buildSessionSearchIndex = async (
  sessionIds: readonly string[],
  signal?: AbortSignal,
  onProgress?: SessionSearchIndexProgress,
): Promise<Map<string, SessionSearchIndexEntry>> => {
  for (const id of sessionIds) {
    if (signal?.aborted) break;
    const meta = readSessionMeta(id);
    const updatedAt = meta?.updatedAt ?? meta?.createdAt;
    const title = meta?.title ?? "";
    const cached = index.get(id);
    if (cached && cached.updatedAt === updatedAt && cached.title === title) {
      onProgress?.(index);
      await yieldToMain();
      continue;
    }
    const repository = await readSessionMessages(id);
    const texts = repository ? extractSessionTexts(repository) : [];
    const entry: SessionSearchIndexEntry = { updatedAt, title, texts };
    if (meta?.createdAt !== undefined) entry.createdAt = meta.createdAt;
    index.set(id, entry);
    onProgress?.(index);
    await yieldToMain();
  }
  return index;
};
