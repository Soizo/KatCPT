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

export type MatchQuality = {
  position: number;
  coverage: number;
  /** The match is a whole word, bounded by non-word characters or the ends. */
  word: boolean;
  /** The matched run preserves the query's case (a case-sensitive hit). */
  caseExact: boolean;
};
export type MatchTier = 0 | 1 | 2 | 3;

/** Short enough to fit the sidebar's single truncated line with the match
 *  still visible: a window around the first case-insensitive match, ellipses
 *  at either cut. */
const SNIPPET_LENGTH = 30;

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

type MappedText = {
  value: string;
  /** Raw source offset of each character in `value`. */
  offsets: number[];
  /** Raw source end offset (exclusive) of each character in `value`. */
  ends: number[];
};

const mapCharacters = (
  text: string,
  transform: (char: string) => string,
): MappedText => {
  let value = "";
  const offsets: number[] = [];
  const ends: number[] = [];
  let rawOffset = 0;
  for (const char of text) {
    const mapped = transform(char);
    const rawEnd = rawOffset + char.length;
    value += mapped;
    for (let index = 0; index < mapped.length; index++) {
      offsets.push(rawOffset);
      ends.push(rawEnd);
    }
    rawOffset = rawEnd;
  }
  return { value, offsets, ends };
};

const identityMapped = (text: string): MappedText => {
  const offsets: number[] = [];
  const ends: number[] = [];
  for (let index = 0; index < text.length; index++) {
    offsets.push(index);
    ends.push(index + 1);
  }
  return { value: text, offsets, ends };
};

/** Normalize punctuation with a raw index map. Length-preserving transforms
 *  map one-to-one; length-changing ones fall back to a per-character map. */
const normalizeMapped = (text: string): MappedText => {
  const value = normalizePunctuation(text);
  if (value.length === text.length) {
    const { offsets, ends } = identityMapped(text);
    return { value, offsets, ends };
  }
  return mapCharacters(text, normalizePunctuation);
};

const PUNCTUATION_RE = /^[\p{P}\p{S}]$/u;

const stripMappedPunctuation = (text: string): MappedText => {
  let value = "";
  const offsets: number[] = [];
  const ends: number[] = [];
  let rawOffset = 0;
  for (const char of text) {
    const rawEnd = rawOffset + char.length;
    if (!PUNCTUATION_RE.test(char)) {
      value += char;
      offsets.push(rawOffset);
      ends.push(rawEnd);
    }
    rawOffset = rawEnd;
  }
  return { value, offsets, ends };
};

type IndexedMatch = RegExpMatchArray & {
  indices?: Array<[number, number] | undefined>;
};

/** Apply one deletion/group-keep regex pass while keeping source offsets. */
const replaceMapped = (
  input: MappedText,
  pattern: RegExp,
  keptGroup: number | null = null,
): MappedText => {
  const flags = pattern.flags.includes("d")
    ? pattern.flags
    : `${pattern.flags}d`;
  const matcher = new RegExp(pattern.source, flags);
  let value = "";
  const offsets: number[] = [];
  const ends: number[] = [];
  let lastIndex = 0;
  const append = (start: number, end: number) => {
    for (let index = start; index < end; index++) {
      const offset = input.offsets[index];
      const endOffset = input.ends[index];
      if (offset === undefined || endOffset === undefined) continue;
      value += input.value[index];
      offsets.push(offset);
      ends.push(endOffset);
    }
  };
  for (const match of input.value.matchAll(matcher)) {
    const start = match.index ?? 0;
    append(lastIndex, start);
    if (keptGroup !== null) {
      const span = (match as IndexedMatch).indices?.[keptGroup];
      if (span) append(span[0], span[1]);
    }
    lastIndex = start + match[0].length;
  }
  append(lastIndex, input.value.length);
  return { value, offsets, ends };
};

const stripMappedMarkdown = (text: string): MappedText => {
  let mapped = identityMapped(text);
  mapped = replaceMapped(mapped, /^[ \t]*(?:```|~~~)[^\n]*$/gm);
  mapped = replaceMapped(
    mapped,
    /^[ \t]*(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/gm,
  );
  mapped = replaceMapped(mapped, /!\[([^\]]*)\]\([^)]*\)/g, 1);
  mapped = replaceMapped(mapped, /\[([^\]]*)\]\([^)]*\)/g, 1);
  mapped = replaceMapped(mapped, /`([^`]*)`/g, 1);
  mapped = replaceMapped(mapped, /`/g);
  mapped = replaceMapped(mapped, /^[ \t]*(?:>[ \t]*)+/gm);
  mapped = replaceMapped(mapped, /^[ \t]*#{1,6}[ \t]+/gm);
  mapped = replaceMapped(mapped, /^[ \t]*(?:[-+*]|\d+[.)])[ \t]+/gm);
  return replaceMapped(mapped, /[*_]/g);
};

/** Remove Unicode punctuation and symbol characters, keeping letters, digits
 *  and whitespace. */
export const stripPunctuation = (text: string): string =>
  stripMappedPunctuation(text).value;

/** Lightweight markdown stripper: drops formatting markers and link targets
 *  while preserving prose words and punctuation. */
export const stripMarkdown = (text: string): string =>
  stripMappedMarkdown(text).value;

type QueryMatcher = {
  raw: string;
  /** Trimmed query in its original case, for case-exact scoring. */
  rawOriginal: string;
  normalized: string;
  markdown: string;
  bare: string;
};

const createQueryMatcher = (query: string): QueryMatcher => {
  const trimmed = query.trim();
  return {
    raw: trimmed.toLowerCase(),
    rawOriginal: trimmed,
    normalized: normalizePunctuation(trimmed).trim().toLowerCase(),
    markdown: stripMarkdown(trimmed).trim().toLowerCase(),
    bare: stripPunctuation(trimmed).trim().toLowerCase(),
  };
};

const WORD_CHAR = /[\p{L}\p{N}_]/u;

/** A run is a whole word when neither neighbour is a letter, digit or
 * underscore, so `SEAB` in "the SEAB exam" qualifies but in "parseable" not. */
const isWholeWord = (text: string, start: number, end: number): boolean => {
  const before = start > 0 ? text[start - 1] : "";
  const after = end < text.length ? text[end] : "";
  return !WORD_CHAR.test(before) && !WORD_CHAR.test(after);
};

/** Best occurrence of the query in the text: whole words beat substrings,
 * case-exact beats case-folded, then the earliest, densest match. */
const findQuality = (
  text: string,
  needleLower: string,
  needleOriginal: string,
): MatchQuality | null => {
  if (!needleLower) return null;
  const lower = text.toLowerCase();
  let best: MatchQuality | null = null;
  let position = lower.indexOf(needleLower);
  while (position !== -1) {
    const end = position + needleLower.length;
    const quality: MatchQuality = {
      position,
      coverage: needleLower.length / Math.max(1, text.length),
      word: isWholeWord(text, position, end),
      caseExact: text.slice(position, end) === needleOriginal,
    };
    if (!best || compareQuality(quality, best) < 0) best = quality;
    position = lower.indexOf(needleLower, end);
  }
  return best;
};

/** Position/coverage only, for the loose tiers where word and case no longer
 * apply to the transformed text. */
const positionQuality = (
  haystackLower: string,
  needle: string,
): MatchQuality | null => {
  if (!needle) return null;
  const position = haystackLower.indexOf(needle);
  if (position < 0) return null;
  return {
    position,
    coverage: needle.length / Math.max(1, haystackLower.length),
    word: false,
    caseExact: false,
  };
};

const matchText = (
  text: string,
  matcher: QueryMatcher,
): { tier: MatchTier; quality: MatchQuality } | null => {
  if (!matcher.raw) return null;
  const rawQuality = findQuality(text, matcher.raw, matcher.rawOriginal);
  if (rawQuality) return { tier: 0, quality: rawQuality };

  if (matcher.normalized) {
    const quality = positionQuality(
      normalizePunctuation(text).toLowerCase(),
      matcher.normalized,
    );
    if (quality) return { tier: 1, quality };
  }
  if (matcher.markdown) {
    const quality = positionQuality(
      stripMarkdown(text).toLowerCase(),
      matcher.markdown,
    );
    if (quality) return { tier: 2, quality };
  }
  if (matcher.bare) {
    const quality = positionQuality(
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

export type RawMatchRange = { start: number; end: number };

const mappedRanges = (mapped: MappedText, needle: string): RawMatchRange[] => {
  if (!needle) return [];
  const haystack = mapped.value.toLowerCase();
  const ranges: RawMatchRange[] = [];
  let start = haystack.indexOf(needle);
  while (start !== -1) {
    const end = start + needle.length;
    const rawStart = mapped.offsets[start];
    const rawEnd = mapped.ends[end - 1];
    if (rawStart !== undefined && rawEnd !== undefined) {
      ranges.push({ start: rawStart, end: rawEnd });
    }
    start = haystack.indexOf(needle, end);
  }
  return ranges;
};

/** Raw-text offset ranges for every non-overlapping occurrence of the query's
 *  best matching tier. Loose tiers map transformed matches back to the raw
 *  span from the first to the last matched source character. */
export const matchRawRanges = (
  text: string,
  query: string,
): RawMatchRange[] => {
  const matcher = createQueryMatcher(query);
  if (!matcher.raw) return [];
  const match = matchText(text, matcher);
  if (!match) return [];
  if (match.tier === 0) {
    const haystack = text.toLowerCase();
    const ranges: RawMatchRange[] = [];
    let start = haystack.indexOf(matcher.raw);
    while (start !== -1) {
      const end = start + matcher.raw.length;
      ranges.push({ start, end });
      start = haystack.indexOf(matcher.raw, end);
    }
    return ranges;
  }
  if (match.tier === 1) {
    return mappedRanges(normalizeMapped(text), matcher.normalized);
  }
  if (match.tier === 2) {
    return mappedRanges(stripMappedMarkdown(text), matcher.markdown);
  }
  return mappedRanges(stripMappedPunctuation(text), matcher.bare);
};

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

/** Whole-word and case-exact hits rank above substrings and case-folded ones;
 * within those, an earlier, denser match wins. */
export const matchQuality = (
  text: string,
  query: string,
): MatchQuality | null => {
  const trimmed = query.trim();
  if (!trimmed) return null;
  return findQuality(text, trimmed.toLowerCase(), trimmed);
};

const compareQuality = (a: MatchQuality, b: MatchQuality): number => {
  if (a.word !== b.word) return a.word ? -1 : 1;
  if (a.caseExact !== b.caseExact) return a.caseExact ? -1 : 1;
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
    mapped = normalizeMapped(text);
    transformedNeedle = matcher.normalized;
  } else if (match.tier === 2) {
    mapped = stripMappedMarkdown(text);
    transformedNeedle = matcher.markdown;
  } else if (match.tier === 3) {
    mapped = stripMappedPunctuation(text);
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

/** Rank sessions for a non-empty query. Exposed id-prefix matches come first;
 * then title matches lead over selected-branch and unselected-branch message
 * matches (category). Within a category, whole-word case-exact hits lead over
 * case-folded words and substrings (match grade), then the match tier, then
 * position and coverage. Equal match quality falls back to recency, then id. */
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
      const titleQuality = matchQuality(doc.title, matcher.rawOriginal);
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
      // Whole-word + case-exact (0) beats whole-word (1) beats substring (2);
      // a doc with no text match sits last (3) behind any real hit.
      const wordGrade = quality
        ? quality.word
          ? quality.caseExact
            ? 0
            : 1
          : 2
        : 3;
      const matches = prefixTier === 0 || category !== 3;
      return {
        doc,
        prefixTier,
        wordGrade,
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
    if (a.wordGrade !== b.wordGrade) return a.wordGrade - b.wordGrade;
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

/** How long a batch of fresh index reads may run before publishing partial
 * results and yielding, so a large history ranks in a few passes instead of
 * one macrotask per session. */
const INDEX_BATCH_MS = 12;

/** Build or refresh the cached index for the given stored session ids.
 * Unchanged sessions are reused without a yield; fresh ones are read in short
 * time-boxed batches so a large history never blocks typing, and `onProgress`
 * sees the cache at each batch so callers can rank partial results early. */
export const buildSessionSearchIndex = async (
  sessionIds: readonly string[],
  signal?: AbortSignal,
  onProgress?: SessionSearchIndexProgress,
): Promise<Map<string, SessionSearchIndexEntry>> => {
  let batchStart = performance.now();
  for (const id of sessionIds) {
    if (signal?.aborted) break;
    const meta = readSessionMeta(id);
    const updatedAt = meta?.updatedAt ?? meta?.createdAt;
    const title = meta?.title ?? "";
    const cached = index.get(id);
    if (cached && cached.updatedAt === updatedAt && cached.title === title)
      continue;
    const repository = await readSessionMessages(id);
    const texts = repository ? extractSessionTexts(repository) : [];
    const entry: SessionSearchIndexEntry = { updatedAt, title, texts };
    if (meta?.createdAt !== undefined) entry.createdAt = meta.createdAt;
    index.set(id, entry);
    if (performance.now() - batchStart >= INDEX_BATCH_MS) {
      onProgress?.(index);
      await yieldToMain();
      batchStart = performance.now();
    }
  }
  return index;
};
