import { describe, expect, it } from "vitest";
import {
  createRegexState,
  nextRegexToken,
  type RegexStream,
} from "./code-regex";

/** Minimal stand-in for CodeMirror's StringStream: the tokenizer only needs
 *  these five methods, so the grammar is testable without an editor. */
class FakeStream implements RegexStream {
  pos = 0;
  private readonly text: string;

  constructor(input: string) {
    this.text = input;
  }

  private get string() {
    return this.text;
  }

  eol() {
    return this.pos >= this.string.length;
  }

  peek() {
    return this.eol() ? undefined : this.string[this.pos];
  }

  next() {
    return this.eol() ? undefined : this.string[this.pos++];
  }

  match(pattern: RegExp) {
    const rest = this.string.slice(this.pos);
    const found = rest.match(pattern);
    if (!found || found.index !== 0) return null;
    this.pos += found[0].length;
    return found;
  }

  eatWhile(check: (ch: string) => boolean) {
    let consumed = false;
    while (!this.eol() && check(this.string[this.pos])) {
      this.pos += 1;
      consumed = true;
    }
    return consumed;
  }
}

const tokenize = (input: string) => {
  const stream = new FakeStream(input);
  const state = createRegexState();
  const tokens: Array<[string, string | null]> = [];
  while (!stream.eol()) {
    const from = stream.pos;
    const type = nextRegexToken(stream, state);
    expect(stream.pos, `tokenizer stalled at ${from}`).toBeGreaterThan(from);
    tokens.push([input.slice(from, stream.pos), type]);
  }
  return { tokens, state };
};

describe("nextRegexToken", () => {
  it("colors anchors, alternation and quantifiers", () => {
    expect(tokenize("^a|b$").tokens).toEqual([
      ["^", "anchor"],
      ["a", null],
      ["|", "alternation"],
      ["b", null],
      ["$", "anchor"],
    ]);
    expect(tokenize("x+?").tokens).toEqual([
      ["x", null],
      ["+", "quantifier"],
      ["?", "quantifier"],
    ]);
  });

  it("keeps a character class in one token", () => {
    expect(tokenize("[a-z]+").tokens).toEqual([
      ["[a-z]", "characterClass"],
      ["+", "quantifier"],
    ]);
    expect(tokenize("[^a]").tokens).toEqual([["[^a]", "characterClass"]]);
  });

  it("treats a leading ] as a literal member, not a close", () => {
    expect(tokenize("[]]]").tokens).toEqual([
      ["[]]", "characterClass"],
      ["]", null],
    ]);
    expect(tokenize("[^]]").tokens).toEqual([["[^]]", "characterClass"]]);
  });

  it("lets escapes hold the class together", () => {
    expect(tokenize("[a\\]]").tokens).toEqual([["[a\\]]", "characterClass"]]);
    expect(tokenize("\\d\\.").tokens).toEqual([
      ["\\d", "escape"],
      ["\\.", "escape"],
    ]);
  });

  it("keeps an unterminated class open in the state", () => {
    const { tokens, state } = tokenize("[abc");
    expect(tokens).toEqual([["[abc", "characterClass"]]);
    expect(state.inClass).toBe(true);
  });

  it("reads group modifiers into the group token", () => {
    expect(tokenize("(?:a)").tokens).toEqual([
      ["(?:", "group"],
      ["a", null],
      [")", "group"],
    ]);
    expect(tokenize("(?<name>a)").tokens).toEqual([
      ["(?<name>", "group"],
      ["a", null],
      [")", "group"],
    ]);
    expect(tokenize("(?=a)").tokens).toEqual([
      ["(?=", "group"],
      ["a", null],
      [")", "group"],
    ]);
  });

  it("matches repetition braces, plain braces are literals", () => {
    expect(tokenize("a{2,4}").tokens).toEqual([
      ["a", null],
      ["{2,4}", "quantifier"],
    ]);
    expect(tokenize("a{,3}b").tokens).toEqual([
      ["a", null],
      ["{,3}", "quantifier"],
      ["b", null],
    ]);
    expect(tokenize("a{2}").tokens).toEqual([
      ["a", null],
      ["{2}", "quantifier"],
    ]);
    expect(tokenize("{x}").tokens).toEqual([
      ["{", null],
      ["x", null],
      ["}", null],
    ]);
  });
});
