import { describe, expect, it } from "vitest";
import {
  DEFAULT_DELIMITERS,
  DEFAULT_REMINDER,
  buildVariables,
  delimitersFromLegacyPattern,
  isDefaultDelimiters,
  isValidDelimiters,
  joinSystemPrompt,
  localDate,
  resolveAgentPrompts,
  resolveDelimitedPrompt,
  resolveDelimitedSegments,
  tryConvertLegacyDelimiters,
  type PromptContext,
} from "./prompt-template";
import { DEFAULT_PREFS } from "./defaults";
import { normalize, type Agent, type UserData } from "./user-data-schema";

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
const context: PromptContext = {
  name: "Kat",
  agentId: "kat",
  sessionId: "s1",
  today: "2026-12-08",
  now: "2026-12-08T12:00:00.000Z",
  language: "en",
  tools: ["web_search", "webfetch"],
  connects: ["github"],
  model: "GPT-5.4",
};

const userDataWith = (agent: Record<string, unknown>): UserData =>
  normalize({
    profiles: [
      {
        id: "default",
        name: "Default",
        prefs: DEFAULT_PREFS,
        agents: [{ id: "kat", name: "Kat", ...agent } as Agent],
        activeAgentId: "kat",
        providers: [],
      },
    ],
    activeProfileId: "default",
  });

describe("literal prompt delimiters", () => {
  it("resolves the default braces once and keeps values literal", () => {
    expect(
      resolveDelimitedPrompt(
        "You are {{name}}. Today is {{today}}.",
        vars,
        DEFAULT_DELIMITERS,
      ).text,
    ).toBe("You are Kat. Today is 2026-12-08.");
    expect(
      resolveDelimitedPrompt(
        "{{name}}",
        { name: "{{today}}" },
        DEFAULT_DELIMITERS,
      ).text,
    ).toBe("{{today}}");
  });

  it("treats delimiter metacharacters literally without compiling regex", () => {
    const pair = { open: ".*", close: "$$" };
    const result = resolveDelimitedPrompt(".*name$$ .* missing $$", vars, pair);
    expect(result.text).toBe("Kat .* missing $$");
    expect(isValidDelimiters(pair)).toBe(true);
  });

  it("supports custom and shared left/right symbols", () => {
    expect(
      resolveDelimitedPrompt("Hi [[name]]", vars, { open: "[[", close: "]]" })
        .text,
    ).toBe("Hi Kat");
    expect(
      resolveDelimitedPrompt("Hi {name}", vars, { open: "{", close: "}" }).text,
    ).toBe("Hi Kat");
    const shared = resolveDelimitedPrompt(
      "%name% / %today% / %missing% / %name%",
      { name: "Kat", today: "2026-12-29" },
      { open: "%", close: "%" },
    );
    expect(shared.text).toBe("Kat / 2026-12-29 / %missing% / Kat");
    expect(shared.unknown).toEqual(["missing"]);
  });

  it("recovers a shared-symbol token after non-token text between symbols", () => {
    const result = resolveDelimitedSegments(
      "100% %name%",
      { name: "Kat" },
      { open: "%", close: "%" },
    );
    expect(result.text).toBe("100% Kat");
    expect(result.segments.map((s) => s.text).join("")).toBe("100% Kat");
  });

  it("keeps unknown names literal and never reads inherited properties", () => {
    const result = resolveDelimitedPrompt(
      "Hello {{missing}} {{toString}}",
      vars,
      DEFAULT_DELIMITERS,
    );
    expect(result.text).toBe("Hello {{missing}} {{toString}}");
    expect(result.unknown).toEqual(["missing", "toString"]);
  });

  it("leaves invalid variable tokens unmarked without losing text", () => {
    const result = resolveDelimitedSegments(
      "{{a b}} then {{1bad}} and {{name}}",
      vars,
      DEFAULT_DELIMITERS,
    );
    expect(result.text).toBe("{{a b}} then {{1bad}} and Kat");
    expect(result.unknown).toEqual([]);
    expect(result.segments).toEqual([
      { text: "{{a b}} then {{1bad}} and ", substituted: false },
      { text: "Kat", substituted: true },
    ]);
  });

  it("does not recursively expand substituted segments or run metacharacters", () => {
    const result = resolveDelimitedSegments(
      "{{name}} {{literal}}",
      { name: "{{today}}", literal: "(a+)+$" },
      DEFAULT_DELIMITERS,
    );
    expect(result.text).toBe("{{today}} (a+)+$");
    expect(result.segments).toEqual([
      { text: "{{today}}", substituted: true },
      { text: " ", substituted: false },
      { text: "(a+)+$", substituted: true },
    ]);
  });

  it("marks substituted runs and escapes only when requested", () => {
    const segments = resolveDelimitedSegments(
      "Hi {{name}}, {{missing}}.",
      { name: "<b>" },
      DEFAULT_DELIMITERS,
    );
    expect(segments.segments).toEqual([
      { text: "Hi ", substituted: false },
      { text: "<b>", substituted: true },
      { text: ", ", substituted: false },
      { text: "{{missing}}", substituted: false },
      { text: ".", substituted: false },
    ]);
    expect(
      resolveDelimitedPrompt(
        "<r>{{name}}</r>",
        { name: "</system-reminder>" },
        DEFAULT_DELIMITERS,
        true,
      ).text,
    ).toBe("<r>&lt;/system-reminder&gt;</r>");
    expect(
      resolveDelimitedPrompt(
        DEFAULT_REMINDER,
        { name: "</system-reminder>" },
        DEFAULT_DELIMITERS,
        true,
      ).text,
    ).toContain("&lt;/system-reminder&gt;");
  });

  it("validates delimiter length, characters and defaults", () => {
    expect(isValidDelimiters({ open: "%", close: "%" })).toBe(true);
    expect(isValidDelimiters({ open: "", close: "}}" })).toBe(false);
    expect(isValidDelimiters({ open: "{{", close: "" })).toBe(false);
    expect(isValidDelimiters({ open: "a".repeat(17), close: "}}" })).toBe(
      false,
    );
    expect(isValidDelimiters({ open: "a\0", close: "}}" })).toBe(false);
    expect(isValidDelimiters({ open: "{{", close: "}\n" })).toBe(false);
    expect(isValidDelimiters({ open: "\r", close: "}}" })).toBe(false);
    expect(isValidDelimiters("{{")).toBe(false);
    expect(isDefaultDelimiters(DEFAULT_DELIMITERS)).toBe(true);
    expect(isDefaultDelimiters({ open: "[[", close: "]]" })).toBe(false);
  });

  it("converts only simple legacy literal wrappers", () => {
    const legacyDefault = "\\{\\{([a-zA-Z_][\\w.]*)\\}\\}";
    expect(tryConvertLegacyDelimiters(legacyDefault)).toEqual(
      DEFAULT_DELIMITERS,
    );
    expect(tryConvertLegacyDelimiters("\\{\\{([a-z_]+)\\}\\}")).toEqual({
      open: "{{",
      close: "}}",
    });
    expect(tryConvertLegacyDelimiters("<<([a-z_]+)>>")).toEqual({
      open: "<<",
      close: ">>",
    });
    expect(tryConvertLegacyDelimiters("\\d{2}-(.*)\\s+([a-z]+)")).toBeNull();
    expect(tryConvertLegacyDelimiters("([a-z]+)")).toBeNull();
    expect(tryConvertLegacyDelimiters("(?<x>\\w+)")).toBeNull();
    expect(tryConvertLegacyDelimiters(42)).toBeNull();
    expect(delimitersFromLegacyPattern("\\d{2}-(.*)\\s+([a-z]+)")).toEqual(
      DEFAULT_DELIMITERS,
    );
  });
});

describe("built-in variables and joinSystemPrompt", () => {
  it("builds built-in variables and local date without script context", () => {
    expect(buildVariables(context)).toEqual(vars);
    expect("localDateTime" in buildVariables(context)).toBe(false);
    const noSession = buildVariables({ ...context, sessionId: undefined });
    expect("sessionId" in noSession).toBe(false);
    expect(buildVariables({ ...context, tools: [] }).tools).toBe("");
    expect(buildVariables({ ...context, connects: [] }).connects).toBe("");
    expect(localDate(new Date(2026, 11, 8))).toBe("2026-12-08");
  });

  it("joins persona and extra with one blank line", () => {
    expect(joinSystemPrompt("A", "B")).toBe("A\n\nB");
    expect(joinSystemPrompt("A", undefined)).toBe("A");
    expect(joinSystemPrompt(undefined, "B")).toBe("B");
    expect(joinSystemPrompt()).toBe("");
  });
});

describe("resolveAgentPrompts", () => {
  it("resolves synchronously from built-in variables only", () => {
    const resolved = resolveAgentPrompts({
      context,
      delimiters: DEFAULT_DELIMITERS,
      system: "You are {{name}}.",
      reminder: "Today is {{today}}.",
    });
    expect(resolved).not.toBeInstanceOf(Promise);
    expect(resolved.vars).toEqual(vars);
    expect(resolved.system).toBe("You are Kat.");
    expect(resolved.reminder).toBe("Today is 2026-12-08.");
    expect(resolved.unknown).toEqual([]);
  });

  it("escapes reminder values, not system values, and merges unknown names", () => {
    const resolved = resolveAgentPrompts({
      context: { ...context, name: "<b>" },
      delimiters: DEFAULT_DELIMITERS,
      system: "{{name}} {{missing}} {{sysOnly}}",
      reminder: "{{name}} {{missing}} {{remOnly}}",
    });
    expect(resolved.system).toBe("<b> {{missing}} {{sysOnly}}");
    expect(resolved.reminder).toBe("&lt;b&gt; {{missing}} {{remOnly}}");
    expect(resolved.unknown).toEqual(["missing", "sysOnly", "remOnly"]);
    expect(resolved.systemSegments.map((s) => s.text).join("")).toBe(
      resolved.system,
    );
    expect(resolved.reminderSegments.map((s) => s.text).join("")).toBe(
      resolved.reminder,
    );
  });

  it("outputs an empty reminder when none is passed and uses custom symbols", () => {
    const resolved = resolveAgentPrompts({
      context,
      delimiters: { open: "%", close: "%" },
      system: "Hi %name%",
    });
    expect(resolved.system).toBe("Hi Kat");
    expect(resolved.reminder).toBe("");
    expect(resolved.reminderSegments).toEqual([]);
  });
});

describe("agent placeholder schema normalization", () => {
  it("adopts valid delimiters and omits default delimiters", () => {
    const custom = userDataWith({
      delimiters: { open: "[[", close: "]]" },
    }).profiles[0]!.agents[0]!;
    expect(custom.delimiters).toEqual({ open: "[[", close: "]]" });

    const standard = userDataWith({
      delimiters: { open: "{{", close: "}}" },
    }).profiles[0]!.agents[0]!;
    expect(standard.delimiters).toBeUndefined();
  });

  it("converts a legacy template pattern and deletes template", () => {
    const agent = userDataWith({
      template: { pattern: "\\[\\[(\\w+)\\]\\]", flags: "g" },
    }).profiles[0]!.agents[0]!;
    expect(agent.delimiters).toEqual({ open: "[[", close: "]]" });
    expect(agent.legacyPattern).toBeUndefined();
    expect("template" in agent).toBe(false);
  });

  it("archives an unconvertible legacy pattern without executing it", () => {
    const raw = "\\w+-([a-z]+)-\\d+";
    const agent = userDataWith({
      template: { pattern: raw, flags: "g" },
    }).profiles[0]!.agents[0]!;
    expect(agent.delimiters).toBeUndefined();
    expect(agent.legacyPattern).toBe(raw);
    expect("template" in agent).toBe(false);
    // Idempotent on subsequent loads.
    expect(userDataWith(agent).profiles[0]!.agents[0]).toEqual(agent);
  });

  it("keeps legacyPattern and variables strings only as inert archives", () => {
    const agent = userDataWith({
      legacyPattern: "([a-z]+)",
      variables: "return { name: 'nope' };",
    }).profiles[0]!.agents[0]!;
    expect(agent.legacyPattern).toBe("([a-z]+)");
    expect(agent.variables).toBe("return { name: 'nope' };");

    const cleaned = userDataWith({
      legacyPattern: 7,
      variables: 9,
    }).profiles[0]!.agents[0]!;
    expect(cleaned.legacyPattern).toBeUndefined();
    expect(cleaned.variables).toBeUndefined();
  });

  it("never strips a user-set DEFAULT_REMINDER in normalize", () => {
    const agent = userDataWith({ reminder: DEFAULT_REMINDER }).profiles[0]!
      .agents[0]!;
    expect(agent.reminder).toBe(DEFAULT_REMINDER);
  });
});
