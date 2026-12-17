/** Regex tokenizing for the settings Pattern field. CodeMirror 6 has no
 *  bundled regex grammar, so this is a small streaming tokenizer: it colors
 *  the structure of a pattern (character classes, escapes, quantifiers,
 *  groups, anchors, alternation) without validating the regex. The pure
 *  token step is exported for tests; `StreamLanguage.define` runs it. */

import type { StreamParser } from "@codemirror/language";
import { tags } from "@lezer/highlight";

export type RegexState = {
  /** A `[` class was opened and not yet closed on this line. */
  inClass: boolean;
};

export const createRegexState = (): RegexState => ({ inClass: false });

/** The slice of CodeMirror's `StringStream` the tokenizer uses; the real
 *  class satisfies it, and tests can hand in a plain fake. */
export type RegexStream = {
  eol(): boolean;
  peek(): string | undefined;
  next(): string | void;
  match(pattern: RegExp): RegExpMatchArray | null | boolean;
  eatWhile(match: (ch: string) => boolean): boolean;
};

const SPECIAL = "\\^$*+?()[]{}|.";

/** Consume a class body to its closing `]` (escapes included, a leading
 *  `]` already eaten as a literal); keep the state open at line end. */
const readClassTail = (stream: RegexStream, state: RegexState) => {
  while (!stream.eol()) {
    const ch = stream.next();
    if (ch === "\\") {
      stream.next();
      continue;
    }
    if (ch === "]") {
      state.inClass = false;
      return "characterClass";
    }
  }
  state.inClass = true; // open across the line break
  return "characterClass";
};

/** Consume `(` plus any group modifier: `(?:`, `(?=`, `(?<=`, `(?<name>`,
 *  inline flags. The body keeps being tokenized as the pattern. */
const readGroup = (stream: RegexStream) => {
  stream.next(); // (
  if (stream.peek() !== "?") return;
  stream.next(); // ?
  const mod = stream.peek();
  if (mod === "<") {
    stream.next();
    if (stream.peek() === "=" || stream.peek() === "!") {
      stream.next(); // (?<= (?<!
      return;
    }
    stream.eatWhile((ch) => ch !== ">"); // (?<name>
    if (stream.peek() === ">") stream.next();
    return;
  }
  if (mod === "=" || mod === "!") {
    stream.next(); // (?= (?!
    return;
  }
  if (mod === ":") {
    stream.next(); // (?:
    return;
  }
  stream.eatWhile((ch) => "gimsuyd".includes(ch));
};

/** Read one token, advancing past it. Plain literals return null so they
 *  keep the field's text color. */
export const nextRegexToken = (
  stream: RegexStream,
  state: RegexState,
): string | null => {
  if (stream.eol()) return null;
  if (state.inClass) return readClassTail(stream, state);
  switch (stream.peek()) {
    case "\\":
      stream.next();
      stream.next();
      return "escape";
    case "[":
      stream.next();
      if (stream.peek() === "^") stream.next();
      if (stream.peek() === "]") stream.next(); // a leading ] is a literal
      return readClassTail(stream, state);
    case "^":
    case "$":
      stream.next();
      return "anchor";
    case "*":
    case "+":
    case "?":
      stream.next();
      return "quantifier";
    case "{":
      if (stream.match(/^\{(?:[0-9]+(?:,[0-9]*)?|,[0-9]+)\}/))
        return "quantifier";
      stream.next();
      return null;
    case "(":
      readGroup(stream);
      return "group";
    case ")":
      stream.next();
      return "group";
    case "]": // stray closers outside their pair are literals
    case "}":
      stream.next();
      return null;
    case "|":
      stream.next();
      return "alternation";
    case ".":
      stream.next();
      return "dot";
    default:
      stream.eatWhile((ch) => !SPECIAL.includes(ch));
      return null;
  }
};

export const regexStreamParser: StreamParser<RegexState> = {
  name: "regex",
  startState: createRegexState,
  token: nextRegexToken,
  tokenTable: {
    characterClass: tags.className,
    escape: tags.escape,
    anchor: tags.keyword,
    quantifier: tags.keyword,
    group: tags.bracket,
    alternation: tags.operator,
    dot: tags.operator,
  },
};
