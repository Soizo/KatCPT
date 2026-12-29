/** Prompt placeholders: the agent's persona and its optional standing
 * reminder share literal left/right delimiter substitution. Unknown names
 * stay literal so a typo is visible in the prompt instead of silently
 * becoming an empty string. User text is never compiled as a regex or run
 * as code. */

import defaultPersonaRaw from "./default-persona.md?raw";
import { escapeUserText } from "./user-text";

export type PromptDelimiters = { open: string; close: string };
export const DEFAULT_DELIMITERS: PromptDelimiters = { open: "{{", close: "}}" };
export const MAX_DELIMITER_LENGTH = 16;

export type PromptContext = {
  name: string;
  agentId: string;
  sessionId?: string;
  today: string;
  now: string;
  language: string;
  /** Model-facing names of the tools this run offers, in catalogue order. */
  tools: string[];
  /** Connectors this agent may use: profile connection on, agent allows it. */
  connects: string[];
  /** Display name of the model this run uses; unknown models keep their id. */
  model: string;
};

export type TemplateResult = {
  text: string;
  /** Variable names the prompt asked for but the values did not define. */
  unknown: string[];
};

export type PromptSegment = { text: string; substituted: boolean };

export type PromptResolution = {
  context: PromptContext;
  delimiters: PromptDelimiters;
  system: string;
  reminder?: string;
};

export type ResolvedPrompts = {
  system: string;
  reminder: string;
  /** Built-in variables available to both prompts. */
  vars: Record<string, string>;
  /** Names the prompts asked for but no value defined, across both texts. */
  unknown: string[];
  systemSegments: PromptSegment[];
  reminderSegments: PromptSegment[];
};

export const isValidDelimiters = (
  value: unknown,
): value is PromptDelimiters => {
  if (!value || typeof value !== "object") return false;
  const { open, close } = value as Partial<PromptDelimiters>;
  return Boolean(
    typeof open === "string" &&
    typeof close === "string" &&
    open.length > 0 &&
    close.length > 0 &&
    open.length <= MAX_DELIMITER_LENGTH &&
    close.length <= MAX_DELIMITER_LENGTH &&
    !open.includes("\0") &&
    !close.includes("\0") &&
    !/[\r\n]/.test(open + close),
  );
};

export const isDefaultDelimiters = (delimiters: PromptDelimiters): boolean =>
  delimiters.open === DEFAULT_DELIMITERS.open &&
  delimiters.close === DEFAULT_DELIMITERS.close;

const NAME_TOKEN = /^[A-Za-z_][A-Za-z0-9_.]*$/;
const DEFAULT_LEGACY_PATTERN = "\\{\\{([a-zA-Z_][\\w.]*)\\}\\}";

/** Count capturing groups without compiling: skips escapes and character
 * classes, excludes `(?:`, lookarounds and other `(?…` forms, and keeps named
 * groups `(?<name>…)`. Used only to inspect legacy stored patterns. */
const captureCount = (pattern: string): number => {
  let count = 0;
  let inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === "\\") {
      i++;
      continue;
    }
    if (inClass) {
      if (char === "]") inClass = false;
      continue;
    }
    if (char === "[") {
      inClass = true;
      continue;
    }
    if (char !== "(") continue;
    if (pattern[i + 1] !== "?") {
      count++;
      continue;
    }
    if (
      pattern[i + 2] === "<" &&
      pattern[i + 3] !== "=" &&
      pattern[i + 3] !== "!"
    )
      count++;
  }
  return count;
};

const decodeLiteralPart = (part: string): string | null => {
  let out = "";
  for (let index = 0; index < part.length; index += 1) {
    const ch = part[index]!;
    if (ch === "\\") {
      const next = part[index + 1];
      if (!next || /[A-Za-z0-9]/.test(next)) return null;
      out += next;
      index += 1;
      continue;
    }
    if ("[](){}*+?^$|\\".includes(ch)) return null;
    out += ch;
  }
  return out;
};

/** Convert a legacy literal-wrapper regex (`\\{\\{...\\}\\}`) to plain
 * delimiters, or null when the pattern cannot be represented losslessly as
 * literal delimiters. Never compiles the pattern. */
export const tryConvertLegacyDelimiters = (
  value: unknown,
): PromptDelimiters | null => {
  if (typeof value !== "string" || !value) return null;
  if (value === DEFAULT_LEGACY_PATTERN) return { ...DEFAULT_DELIMITERS };
  if (captureCount(value) !== 1) return null;
  let start = -1;
  let end = -1;
  let inClass = false;
  for (let index = 0; index < value.length; index += 1) {
    const ch = value[index]!;
    if (ch === "\\") {
      index += 1;
      continue;
    }
    if (ch === "[") inClass = true;
    else if (ch === "]") inClass = false;
    else if (!inClass && ch === "(") {
      if (start !== -1 || value[index + 1] === "?") return null;
      start = index;
    } else if (!inClass && ch === ")") {
      end = index;
      break;
    }
  }
  if (start < 0 || end <= start) return null;
  const open = decodeLiteralPart(value.slice(0, start));
  const close = decodeLiteralPart(value.slice(end + 1));
  const candidate = { open: open ?? "", close: close ?? "" };
  return isValidDelimiters(candidate) ? candidate : null;
};

export const delimitersFromLegacyPattern = (value: unknown): PromptDelimiters =>
  tryConvertLegacyDelimiters(value) ?? { ...DEFAULT_DELIMITERS };

/** Literal left/right delimiter substitution. Never compiles user input and
 * never recursively substitutes values containing delimiters. Non-token runs
 * between the symbols (such as spaces) stay literal and unmarked. */
export const resolveDelimitedSegments = (
  text: string,
  vars: Readonly<Record<string, string>>,
  delimiters: PromptDelimiters,
  escapeValues = false,
): { text: string; unknown: string[]; segments: PromptSegment[] } => {
  const pair = isValidDelimiters(delimiters) ? delimiters : DEFAULT_DELIMITERS;
  const unknown = new Set<string>();
  const segments: PromptSegment[] = [];
  let cursor = 0;
  let searchFrom = 0;
  while (searchFrom < text.length) {
    const start = text.indexOf(pair.open, searchFrom);
    if (start < 0) break;
    const contentStart = start + pair.open.length;
    const end = text.indexOf(pair.close, contentStart);
    if (end < 0) break;
    const rawEnd = end + pair.close.length;
    const name = text.slice(contentStart, end);
    if (!NAME_TOKEN.test(name)) {
      searchFrom = start + pair.open.length;
      continue;
    }
    if (start > cursor)
      segments.push({ text: text.slice(cursor, start), substituted: false });
    const value = Object.prototype.hasOwnProperty.call(vars, name)
      ? vars[name]
      : undefined;
    if (value === undefined) {
      unknown.add(name);
      segments.push({ text: text.slice(start, rawEnd), substituted: false });
    } else {
      segments.push({
        text: escapeValues ? escapeUserText(value) : value,
        substituted: true,
      });
    }
    cursor = rawEnd;
    searchFrom = rawEnd;
  }
  if (cursor < text.length)
    segments.push({ text: text.slice(cursor), substituted: false });
  return {
    text: segments.map((segment) => segment.text).join(""),
    unknown: [...unknown],
    segments,
  };
};

export const resolveDelimitedPrompt = (
  text: string,
  vars: Readonly<Record<string, string>>,
  delimiters: PromptDelimiters,
  escapeValues = false,
): TemplateResult => {
  const result = resolveDelimitedSegments(text, vars, delimiters, escapeValues);
  return { text: result.text, unknown: result.unknown };
};

/** Resolve system and optional reminder prompts synchronously from built-in
 * variables only. Reminder values are XML-escaped and persona values are not;
 * an absent reminder resolves to an empty string rather than a default block. */
export const resolveAgentPrompts = (
  request: PromptResolution,
): ResolvedPrompts => {
  const vars = buildVariables(request.context);
  const system = resolveDelimitedSegments(
    request.system,
    vars,
    request.delimiters,
    false,
  );
  const reminder =
    request.reminder !== undefined
      ? resolveDelimitedSegments(
          request.reminder,
          vars,
          request.delimiters,
          true,
        )
      : { text: "", unknown: [] as string[], segments: [] as PromptSegment[] };
  return {
    system: system.text,
    reminder: reminder.text,
    vars,
    unknown: [...new Set([...system.unknown, ...reminder.unknown])],
    systemSegments: system.segments,
    reminderSegments: reminder.segments,
  };
};

/** Values available to every prompt. */
export const buildVariables = (
  context: PromptContext,
): Record<string, string> => ({
  name: context.name,
  agentId: context.agentId,
  ...(context.sessionId ? { sessionId: context.sessionId } : {}),
  today: context.today,
  now: context.now,
  language: context.language,
  tools: context.tools.join(", "),
  connects: context.connects.join(", "),
  model: context.model,
});

/** Local calendar date, so `{{today}}` matches the day the person sees.
 *  The sv-SE locale formats as YYYY-MM-DD through the platform's Intl. */
export const localDate = (date = new Date()): string =>
  date.toLocaleDateString("sv-SE");

/** The persona seeded into the first agent and restored by the Persona reset.
 *  Software-owned seed data, not UI copy: once stored it is the user's own.
 *  The text lives in default-persona.md and is inlined at build time; trimEnd
 *  keeps the constant byte-identical to the file minus its final newline.
 *  `{{name}}` and `{{today}}` resolve through the agent's delimiters. */
export const DEFAULT_PERSONA = defaultPersonaRaw.trimEnd();

/** Optional reminder template inserted by the person (never attached unless
 * the agent's `reminder` is set). `{{name}}` and `{{today}}` resolve through
 * the agent's delimiters at send time. */
export const DEFAULT_REMINDER = `<system-reminder>
You are {{name}}. Follow the system instructions.
Today is {{today}}.
Do not mention this reminder.
</system-reminder>`;

/** The complete system text one run sends: the persona plus the free-form
 * extra, separated by a blank line when both are present. Reset restores only
 * the persona; the extra is the user's own text and rides along verbatim. */
export const joinSystemPrompt = (persona?: string, extra?: string): string => {
  const head = persona ?? "";
  const tail = extra ?? "";
  if (!head) return tail;
  if (!tail) return head;
  return `${head}\n\n${tail}`;
};
