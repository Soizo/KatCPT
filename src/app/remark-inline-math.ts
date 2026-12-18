/** Pandoc-style rules for single-dollar inline math. remark-math's micromark
 *  extension pairs single `$` almost unconditionally (stripping surrounding
 *  padding), so `$ sd $` becomes math "sd" and `$5-$10` becomes "5-". Validate
 *  every single-dollar `inlineMath` node against its source: the opener must
 *  be followed by a non-space, and the closer preceded by a non-space and not
 *  followed by a digit. Invalid nodes are restored to literal text and the
 *  restored run is rescanned with the same rules so a valid `$x$` hidden by
 *  greedy pairing (`$ sd $x$`) still becomes inline math. Double-dollar nodes
 *  are left for `remarkDisplayMath`.
 *
 *  Escaped dollars (`\$`) are already literal from micromark; adjacent text
 *  is only rescanned when its decoded value matches its source, so a decoded
 *  escaped dollar never turns into a delimiter. Escapes inside a rejected
 *  math span are decoded and protected the same way. */

import type { Literal, Root, RootContent } from "mdast";
import type { Point } from "unist";
import type { VFile } from "vfile";

type InlineMath = Literal & { type: "inlineMath"; value: string };
type Text = Literal & { type: "text"; value: string };

/** Stands in for an escaped `$` while scanning; text gets `$`, math `\$`. */
const ESCAPED_DOLLAR = "\u0000";
const ASCII_PUNCTUATION = /^[!-/:-@[-`{-~]$/;

const isWhitespace = (char: string | undefined): boolean =>
  char === undefined || /\s/u.test(char);

const isDigit = (char: string | undefined): boolean =>
  char !== undefined && char >= "0" && char <= "9";

const isValidSingleDollar = (node: InlineMath, source: string): boolean => {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (typeof start !== "number" || typeof end !== "number") return true;
  if (source[start] !== "$" || source[end - 1] !== "$") return true;
  // `$$…$$` is display math handled by remarkDisplayMath.
  if (source[start + 1] === "$") return true;
  // Rule 1: opener followed by non-space.
  if (isWhitespace(source[start + 1])) return false;
  // Rule 2: closer preceded by non-space.
  if (isWhitespace(source[end - 2])) return false;
  // Rule 3: closer not followed by a digit.
  if (isDigit(source[end])) return false;
  return true;
};

const isPlainText = (node: RootContent, source: string): node is Text => {
  if (node.type !== "text") return false;
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (typeof start !== "number" || typeof end !== "number") return false;
  return source.slice(start, end) === node.value;
};

/** Advance a line/column point from `from` to `to` in the raw source. */
const pointAt = (
  base: Point,
  from: number,
  to: number,
  source: string,
): Point => {
  let line = base.line;
  let column = base.column;
  for (let index = from; index < to; index++) {
    if (source.charCodeAt(index) === 10) {
      line++;
      column = 1;
    } else if (source.charCodeAt(index) !== 13) {
      column++;
    }
  }
  return { line, column, offset: to };
};

const rebuildRun = (run: RootContent[], source: string): RootContent[] => {
  const chars: string[] = [];
  const charStarts: number[] = [];
  const charEnds: number[] = [];

  for (const node of run) {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (typeof start !== "number" || typeof end !== "number") continue;

    if (node.type === "text") {
      const value = node.value;
      for (let index = 0; index < value.length; index++) {
        chars.push(value[index]!);
        charStarts.push(start + index);
        charEnds.push(start + index + 1);
      }
      continue;
    }

    // Rejected inlineMath: restore its raw source, decoding backslash escapes
    // as markdown text would, but keep escaped dollars out of delimiter runs.
    const raw = source.slice(start, end);
    let offset = 0;
    while (offset < raw.length) {
      const char = raw[offset]!;
      if (
        char === "\\" &&
        offset + 1 < raw.length &&
        ASCII_PUNCTUATION.test(raw[offset + 1]!)
      ) {
        const escaped = raw[offset + 1]!;
        chars.push(escaped === "$" ? ESCAPED_DOLLAR : escaped);
        charStarts.push(start + offset);
        charEnds.push(start + offset + 2);
        offset += 2;
      } else {
        chars.push(char);
        charStarts.push(start + offset);
        charEnds.push(start + offset + 1);
        offset++;
      }
    }
  }

  const first = run.find(
    (node) =>
      typeof node.position?.start.offset === "number" &&
      node.position.start.line !== undefined,
  );
  const basePoint = first?.position?.start;
  const baseOffset = first?.position?.start.offset;

  const makePosition = (
    node: RootContent,
    firstIndex: number,
    lastIndex: number,
  ): void => {
    const startOffset = charStarts[firstIndex];
    const endOffset = charEnds[lastIndex];
    if (
      startOffset === undefined ||
      endOffset === undefined ||
      !basePoint ||
      typeof baseOffset !== "number"
    )
      return;
    node.position = {
      start: pointAt(basePoint, baseOffset, startOffset, source),
      end: pointAt(basePoint, baseOffset, endOffset, source),
    };
  };

  const out: RootContent[] = [];
  let textValue = "";
  let textStart = -1;
  let textEnd = -1;

  const appendText = (char: string, index: number): void => {
    if (textStart === -1) textStart = index;
    textEnd = index;
    textValue += char === ESCAPED_DOLLAR ? "$" : char;
  };

  const flushText = (): void => {
    if (textStart === -1) return;
    const node: Text = { type: "text", value: textValue };
    makePosition(node, textStart, textEnd);
    out.push(node);
    textValue = "";
    textStart = -1;
    textEnd = -1;
  };

  let index = 0;
  while (index < chars.length) {
    if (chars[index] !== "$") {
      appendText(chars[index]!, index);
      index++;
      continue;
    }

    let runEnd = index;
    while (runEnd < chars.length && chars[runEnd] === "$") runEnd++;
    if (runEnd - index > 1) {
      for (let dollar = index; dollar < runEnd; dollar++)
        appendText("$", dollar);
      index = runEnd;
      continue;
    }

    // Single-dollar opener candidate: rule 1 rejects leading whitespace.
    if (isWhitespace(chars[index + 1])) {
      appendText("$", index);
      index++;
      continue;
    }

    let close = -1;
    let scan = index + 1;
    while (scan < chars.length) {
      if (chars[scan] !== "$") {
        scan++;
        continue;
      }
      let closeRun = scan;
      while (closeRun < chars.length && chars[closeRun] === "$") closeRun++;
      if (
        closeRun - scan === 1 &&
        scan >= index + 2 &&
        !isWhitespace(chars[scan - 1]) &&
        !isDigit(chars[scan + 1])
      ) {
        close = scan;
        break;
      }
      scan = closeRun;
    }

    if (close === -1) {
      appendText("$", index);
      index++;
      continue;
    }

    flushText();
    const content = chars
      .slice(index + 1, close)
      .map((char) => (char === ESCAPED_DOLLAR ? "\\$" : char))
      .join("");
    const math: InlineMath = { type: "inlineMath", value: content };
    makePosition(math, index, close);
    out.push(math);
    index = close + 1;
  }

  flushText();
  return out;
};

const rewriteChildren = (children: RootContent[], source: string): void => {
  const invalid = new Set<RootContent>();
  for (const child of children) {
    if (
      child.type === "inlineMath" &&
      !isValidSingleDollar(child as InlineMath, source)
    )
      invalid.add(child);
  }
  if (invalid.size === 0) return;

  const next: RootContent[] = [];
  let index = 0;
  while (index < children.length) {
    const child = children[index]!;
    const eligible = invalid.has(child) || isPlainText(child, source);
    if (!eligible) {
      next.push(child);
      index++;
      continue;
    }

    let end = index;
    let hasInvalid = false;
    while (end < children.length) {
      const current = children[end]!;
      if (invalid.has(current)) hasInvalid = true;
      else if (!isPlainText(current, source)) break;
      end++;
    }

    const run = children.slice(index, end);
    if (hasInvalid) next.push(...rebuildRun(run, source));
    else next.push(...run);
    index = end;
  }

  children.splice(0, children.length, ...next);
};

const walk = (node: Root | RootContent, source: string): void => {
  if (!("children" in node) || !Array.isArray(node.children)) return;
  const children = node.children as RootContent[];
  rewriteChildren(children, source);
  for (const child of children) walk(child, source);
};

export const remarkInlineMath =
  () =>
  (tree: Root, file: VFile): undefined => {
    walk(tree, String(file.value));
  };
