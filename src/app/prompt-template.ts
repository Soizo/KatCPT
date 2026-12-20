/** Prompt templates: the agent's persona and its standing reminder share one
 * tiny variable language. The pattern is user-owned, but always has exactly one
 * capture group: that group names the variable. Unknown names stay literal so a
 * typo is visible in the prompt instead of silently becoming an empty string. */

import defaultPersonaRaw from "./default-persona.md?raw";
import i18n from "./i18n";
import { escapeUserText } from "./user-text";

export type PromptTemplate = {
  /** Regex source; exactly one capture group names the variable. */
  pattern: string;
  /** JavaScript flags; `g` is always applied. */
  flags: string;
};

export const DEFAULT_TEMPLATE: PromptTemplate = {
  pattern: "\\{\\{([a-zA-Z_][\\w.]*)\\}\\}",
  flags: "g",
};

const MAX_PATTERN = 300;
const ALLOWED_FLAGS = /^[gimsu]*$/;

export type PromptContext = {
  name: string;
  agentId: string;
  sessionId?: string;
  today: string;
  now: string;
  /** Local `YYYY-MM-DD-HH:mm`, available to scripts only. */
  localDateTime: string;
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
  /** Variable names the template asked for but the values did not define. */
  unknown: string[];
};

/** Hand-edited values fall back field by field; a bad flag never loses the
 * pattern, and a missing `g` is added because replacement is global. */
export const normalizeTemplate = (value: unknown): PromptTemplate => {
  const raw = (value ?? {}) as Partial<PromptTemplate>;
  const pattern =
    typeof raw.pattern === "string" && raw.pattern.length > 0
      ? raw.pattern
      : DEFAULT_TEMPLATE.pattern;
  const flags =
    typeof raw.flags === "string" && ALLOWED_FLAGS.test(raw.flags)
      ? raw.flags
      : DEFAULT_TEMPLATE.flags;
  return {
    pattern,
    flags: flags.includes("g") ? flags : `${flags}g`,
  };
};

export const isDefaultTemplate = (template: PromptTemplate): boolean =>
  template.pattern === DEFAULT_TEMPLATE.pattern &&
  template.flags === DEFAULT_TEMPLATE.flags;

/** Count capturing groups without compiling: skips escapes and character
 * classes, excludes `(?:`, lookarounds and other `(?…` forms, and keeps named
 * groups `(?<name>…)`. */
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
    // (?<name>…) captures; (?<=…) and (?<!…) are lookarounds.
    if (
      pattern[i + 2] === "<" &&
      pattern[i + 3] !== "=" &&
      pattern[i + 3] !== "!"
    )
      count++;
  }
  return count;
};

/** Why a template cannot run, or undefined when it is usable. */
export const templateError = (template: PromptTemplate): string | undefined => {
  if (!template.pattern) return i18n.t("template.empty");
  if (template.pattern.length > MAX_PATTERN)
    return i18n.t("template.tooLong", { max: MAX_PATTERN });
  if (!ALLOWED_FLAGS.test(template.flags)) return i18n.t("template.badFlags");
  try {
    new RegExp(template.pattern, template.flags);
  } catch {
    return i18n.t("template.invalidRegex");
  }
  if (captureCount(template.pattern) !== 1)
    return i18n.t("template.captureGroup");
  const withoutGlobal = new RegExp(
    template.pattern,
    template.flags.replaceAll("g", ""),
  );
  const empty = withoutGlobal.exec("");
  if (empty && empty[0] === "") return i18n.t("template.emptyMatch");
  return undefined;
};

const compileTemplate = (template: PromptTemplate): RegExp => {
  const error = templateError(template);
  if (error) throw new Error(error);
  return new RegExp(
    template.pattern,
    template.flags.includes("g") ? template.flags : `${template.flags}g`,
  );
};

/** One pass: a value that itself contains the pattern is not expanded again. */
export const resolvePrompt = (
  text: string,
  vars: Readonly<Record<string, string>>,
  template: PromptTemplate,
  escapeValues = false,
): TemplateResult => {
  const unknown = new Set<string>();
  const regex = compileTemplate(template);
  const resolved = text.replace(regex, (match: string, name: string) => {
    const value = Object.prototype.hasOwnProperty.call(vars, name)
      ? vars[name]
      : undefined;
    if (value === undefined) {
      unknown.add(name);
      return match;
    }
    return escapeValues ? escapeUserText(value) : value;
  });
  return { text: resolved, unknown: [...unknown] };
};

export type PromptSegment = { text: string; substituted: boolean };

/** Like resolvePrompt, but keeps the substituted runs separate so a preview
 *  can mark exactly the text a variable replaced. Unknown names stay literal
 *  (unmarked); the segments join back to resolvePrompt's text. */
export const resolvePromptSegments = (
  text: string,
  vars: Readonly<Record<string, string>>,
  template: PromptTemplate,
  escapeValues = false,
): PromptSegment[] => {
  const regex = compileTemplate(template);
  const segments: PromptSegment[] = [];
  let last = 0;
  for (const match of text.matchAll(regex)) {
    const index = match.index ?? 0;
    const name = match[1];
    if (index > last)
      segments.push({ text: text.slice(last, index), substituted: false });
    const value = Object.prototype.hasOwnProperty.call(vars, name)
      ? vars[name]
      : undefined;
    if (value === undefined) {
      segments.push({ text: match[0], substituted: false });
    } else {
      segments.push({
        text: escapeValues ? escapeUserText(value) : value,
        substituted: true,
      });
    }
    last = index + match[0].length;
  }
  if (last < text.length)
    segments.push({ text: text.slice(last), substituted: false });
  return segments;
};

/** Values available to every template before any user script runs. */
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

/** Local date and time in the default script's `currentDateTime` shape:
 * `2026-12-08-20:12`. Script-only; not a template variable. */
export const localDateTime = (date = new Date()): string => {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${localDate(date)}-${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

/** The persona seeded into the first agent and restored by the Persona reset.
 *  Software-owned seed data, not UI copy: once stored it is the user's own.
 *  The text lives in default-persona.md and is inlined at build time; trimEnd
 *  keeps the constant byte-identical to the file minus its final newline.
 *  `{{name}}` and `{{today}}` resolve through the agent's template pattern. */
export const DEFAULT_PERSONA = defaultPersonaRaw.trimEnd();

/** The reminder used until the person edits one. It is a full text block: the
 * tags are part of the editable value, not a wrapper added later. `{{name}}`
 * and `{{today}}` resolve through the agent's template pattern at send time. */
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

/** Starter script for the Variables block: it reads the agent's name from the
 * script context. `ctx` is the plain object below; see the comment in the
 * snippet for the fields a script can read. */
export const DEFAULT_VARIABLES_SCRIPT = `const { agent, localDateTime } = ctx;
return {
  name: agent.name,
  currentDateTime: localDateTime,
};`;
