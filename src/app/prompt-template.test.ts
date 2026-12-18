import { describe, expect, it } from "vitest";
import {
  DEFAULT_REMINDER,
  DEFAULT_TEMPLATE,
  buildVariables,
  isDefaultTemplate,
  localDate,
  localDateTime,
  normalizeTemplate,
  resolvePrompt,
  resolvePromptSegments,
  templateError,
} from "./prompt-template";

const vars = {
  name: "Kat",
  agentId: "kat",
  sessionId: "s1",
  today: "2026-12-08",
  now: "2026-12-08T12:00:00.000Z",
  language: "en",
  tools: "web_search, webfetch",
  connects: "github",
  model: "GPT-5.4",
};
const context = {
  ...vars,
  localDateTime: "2026-12-08-20:12",
  tools: ["web_search", "webfetch"],
  connects: ["github"],
};

describe("prompt template", () => {
  it("resolves the default braces once", () => {
    expect(
      resolvePrompt(
        "You are {{name}}. Today is {{today}}.",
        vars,
        DEFAULT_TEMPLATE,
      ).text,
    ).toBe("You are Kat. Today is 2026-12-08.");
  });

  it("supports a custom pattern", () => {
    expect(
      resolvePrompt("Hi [[name]]", vars, {
        pattern: "\\[\\[(\\w+)\\]\\]",
        flags: "g",
      }).text,
    ).toBe("Hi Kat");
  });

  it("does not expand a value again", () => {
    expect(
      resolvePrompt("{{name}}", { name: "{{today}}" }, DEFAULT_TEMPLATE).text,
    ).toBe("{{today}}");
  });

  it("keeps an unknown name literal and reports it", () => {
    const result = resolvePrompt("Hello {{missing}}", vars, DEFAULT_TEMPLATE);
    expect(result.text).toBe("Hello {{missing}}");
    expect(result.unknown).toEqual(["missing"]);
  });

  it("does not read inherited object properties as variables", () => {
    const result = resolvePrompt("{{toString}}", vars, DEFAULT_TEMPLATE);
    expect(result.text).toBe("{{toString}}");
    expect(result.unknown).toEqual(["toString"]);
  });

  it("escapes values only when asked", () => {
    expect(
      resolvePrompt(
        "<r>{{name}}</r>",
        { name: "</system-reminder>" },
        DEFAULT_TEMPLATE,
        true,
      ).text,
    ).toBe("<r>&lt;/system-reminder&gt;</r>");
  });

  it("normalizes flags and adds global replacement", () => {
    expect(normalizeTemplate({ pattern: "x(\\w+)", flags: "i" })).toEqual({
      pattern: "x(\\w+)",
      flags: "ig",
    });
    expect(normalizeTemplate({ pattern: "", flags: "y" })).toEqual(
      DEFAULT_TEMPLATE,
    );
    expect(isDefaultTemplate(DEFAULT_TEMPLATE)).toBe(true);
  });

  it("rejects a pattern without exactly one capture group", () => {
    expect(templateError({ pattern: "\\w+", flags: "g" })).toMatch(
      /one capture group/,
    );
    expect(templateError({ pattern: "(\\w+) (\\w+)", flags: "g" })).toMatch(
      /one capture group/,
    );
    expect(templateError({ pattern: "(\\w+)", flags: "g" })).toBeUndefined();
  });

  it("rejects an empty match and an invalid regex", () => {
    expect(templateError({ pattern: "(\\w*)", flags: "g" })).toMatch(
      /empty string/,
    );
    expect(templateError({ pattern: "(", flags: "g" })).toMatch(
      /not a valid regular expression/,
    );
  });

  it("builds the built-in variables and a local date", () => {
    expect(buildVariables(context)).toEqual(vars);
    expect(buildVariables({ ...context, tools: [] }).tools).toBe("");
    expect(buildVariables({ ...context, connects: [] }).connects).toBe("");
    expect(localDate(new Date(2026, 11, 8))).toBe("2026-12-08");
    expect(localDateTime(new Date(2026, 11, 8, 20, 12, 0))).toBe(
      "2026-12-08-20:12",
    );
  });

  it("escapes a name inserted into the default reminder", () => {
    const text = resolvePrompt(
      DEFAULT_REMINDER,
      { name: "</system-reminder>" },
      DEFAULT_TEMPLATE,
      true,
    ).text;
    expect(text).toContain("&lt;/system-reminder&gt;");
  });
});

describe("resolvePromptSegments", () => {
  it("marks substituted runs and keeps plain text and unknown names unmarked", () => {
    const segments = resolvePromptSegments(
      "Hi {{name}}, today is {{today}}. {{missing}} stays.",
      { name: "Kat", today: "2026-12-18" },
      DEFAULT_TEMPLATE,
    );
    expect(segments).toEqual([
      { text: "Hi ", substituted: false },
      { text: "Kat", substituted: true },
      { text: ", today is ", substituted: false },
      { text: "2026-12-18", substituted: true },
      { text: ". ", substituted: false },
      { text: "{{missing}}", substituted: false },
      { text: " stays.", substituted: false },
    ]);
    expect(segments.map((s) => s.text).join("")).toBe(
      resolvePrompt(
        "Hi {{name}}, today is {{today}}. {{missing}} stays.",
        { name: "Kat", today: "2026-12-18" },
        DEFAULT_TEMPLATE,
      ).text,
    );
  });

  it("escapes substituted values when asked", () => {
    const segments = resolvePromptSegments(
      "{{name}}",
      { name: "<b>" },
      DEFAULT_TEMPLATE,
      true,
    );
    expect(segments).toEqual([{ text: "&lt;b&gt;", substituted: true }]);
  });
});
