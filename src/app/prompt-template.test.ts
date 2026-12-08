import { describe, expect, it } from "vitest";
import {
  DEFAULT_REMINDER,
  DEFAULT_TEMPLATE,
  DEFAULT_VARIABLES_SCRIPT,
  buildVariables,
  isDefaultTemplate,
  localDate,
  localDateTime,
  normalizeTemplate,
  resolvePrompt,
  templateError,
} from "./prompt-template";

const vars = {
  name: "Kat",
  agentId: "kat",
  sessionId: "s1",
  today: "2026-12-08",
  now: "2026-12-08T12:00:00.000Z",
  language: "en",
};
const context = { ...vars, localDateTime: "2026-12-08-20:12" };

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
    expect(localDate(new Date(2026, 11, 8))).toBe("2026-12-08");
    expect(localDateTime(new Date(2026, 11, 8, 20, 12, 0))).toBe(
      "2026-12-08-20:12",
    );
  });

  it("ships a full default reminder with a name variable", () => {
    expect(DEFAULT_REMINDER).toContain("<system-reminder>");
    expect(DEFAULT_REMINDER).toContain("{{name}}");
    expect(DEFAULT_REMINDER).toContain("</system-reminder>");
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

  it("provides a starter script that reads the agent name", () => {
    expect(DEFAULT_VARIABLES_SCRIPT).toContain("ctx");
    expect(DEFAULT_VARIABLES_SCRIPT).toContain("agent.name");
  });
});
