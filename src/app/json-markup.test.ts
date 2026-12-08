// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import {
  MarkupError,
  markupLine,
  parseBlock,
  serializeBlock,
} from "./json-markup";

const bodyOf = (type: string, source: string): string => {
  if (source === `<katcpt:${type}/>`) return "";
  const open = `<katcpt:${type}>`;
  const close = `</katcpt:${type}>`;
  return source.slice(open.length, source.length - close.length);
};

const roundTrip = (value: Record<string, unknown>) => {
  const source = serializeBlock("test", value);
  return parseBlock("test", bodyOf("test", source));
};

const errorCode = (source: string): string => {
  try {
    parseBlock("test", source);
  } catch (error) {
    return error instanceof MarkupError ? error.code : "other";
  }
  return "ok";
};

describe("JSON markup", () => {
  it("round-trips every JSON shape", () => {
    const value = {
      text: "hi",
      number: 875,
      negative: -1.5,
      yes: true,
      no: false,
      nothing: null,
      empty: "",
      list: [1, "two", { three: 3 }, [true, null]],
      object: { nested: { ok: true } },
      emptyList: [],
      emptyObject: {},
    };

    expect(roundTrip(value)).toEqual(value);
  });

  it("keeps Python code readable and exact", () => {
    const code =
      'import matplotlib\nprint("hi")\nif a < b & c:\n    print(a & b)';
    const source = serializeBlock("test", { args: { code } });

    expect(source).toContain('import matplotlib\nprint("hi")');
    expect(source).toContain("a &lt; b &amp; c");
    expect(roundTrip({ args: { code } })).toEqual({ args: { code } });
  });

  it("keeps leading, trailing and CR whitespace", () => {
    const value = { blank: "\n  hi\n", cr: "a\r\nb", tab: "\ta\t" };
    expect(roundTrip(value)).toEqual(value);
  });

  it("keeps strings that look like other types as strings", () => {
    const value = { number: "875", boolean: "true", nothing: "null" };
    const parsed = roundTrip(value);
    expect(parsed).toEqual(value);
    expect(typeof parsed.number).toBe("string");
    expect(typeof parsed.boolean).toBe("string");
  });

  it("escapes key names XML cannot use as tags", () => {
    const value = {
      "with space": 1,
      "a.b": 2,
      entry: 3,
      item: 4,
      "xml:lang": 5,
      t: "plain",
      'quote"line\nnext\ttab': 6,
    };

    const source = serializeBlock("test", value);
    expect(source).toContain('<entry name="with space"');
    expect(source).toContain('<entry name="entry"');
    expect(source).toContain('<entry name="item"');
    expect(roundTrip(value)).toEqual(value);
  });

  it("round-trips an empty part", () => {
    expect(serializeBlock("test", {})).toBe("<katcpt:test/>");
    expect(roundTrip({})).toEqual({});
  });

  it("reports a bad value marker", () => {
    expect(errorCode('<x t="wat">1</x>')).toBe("bad-type");
  });

  it("reports malformed XML", () => {
    expect(errorCode("<x>unclosed")).toBe("invalid-xml");
    expect(markupLine(new MarkupError("invalid-xml", "line 3"))).toBe(3);
  });

  it("rejects declarations", () => {
    expect(errorCode("<!DOCTYPE x><x/>")).toBe("invalid-xml");
    expect(errorCode('<!ENTITY x "y"><x>&x;</x>')).toBe("invalid-xml");
  });

  it("reports duplicate fields and bad array items", () => {
    expect(errorCode("<a>1</a><a>2</a>")).toBe("duplicate-key");
    expect(errorCode('<x t="a"><y/></x>')).toBe("bad-value");
  });

  it("requires a name on an entry", () => {
    expect(errorCode("<entry>1</entry>")).toBe("bad-attribute");
  });

  it("rejects text between object fields", () => {
    expect(errorCode("stray<a>1</a>")).toBe("unexpected-text");
  });
});
