/** Prompt templates: the agent's persona and its standing reminder share one
 * tiny variable language. The pattern is user-owned, but always has exactly one
 * capture group: that group names the variable. Unknown names stay literal so a
 * typo is visible in the prompt instead of silently becoming an empty string. */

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
  currentDateTime: string;
  language: string;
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
  if (!template.pattern) return "The pattern is empty.";
  if (template.pattern.length > MAX_PATTERN)
    return `The pattern is longer than ${MAX_PATTERN} characters.`;
  if (!ALLOWED_FLAGS.test(template.flags))
    return "Use only g, i, m, s and u flags.";
  try {
    new RegExp(template.pattern, template.flags);
  } catch {
    return "The pattern is not a valid regular expression.";
  }
  if (captureCount(template.pattern) !== 1)
    return "The pattern needs exactly one capture group, for example \\{\\{([a-zA-Z_][\\w.]*)\\}\\}.";
  const withoutGlobal = new RegExp(
    template.pattern,
    template.flags.replaceAll("g", ""),
  );
  const empty = withoutGlobal.exec("");
  if (empty && empty[0] === "") return "The pattern matches an empty string.";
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

/** Values available to every template before any user script runs. */
export const buildVariables = (
  context: PromptContext,
): Record<string, string> => ({
  name: context.name,
  agentId: context.agentId,
  ...(context.sessionId ? { sessionId: context.sessionId } : {}),
  today: context.today,
  now: context.now,
  currentDateTime: context.currentDateTime,
  language: context.language,
});

/** Local calendar date, so `{{today}}` matches the day the person sees. */
export const localDate = (date = new Date()): string => {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

/** Local date and time to the second; `currentDateTime` is explicitly
 * volatile, so it sits outside the cacheable prefix only if the person uses it
 * in the reminder. */
export const localDateTime = (date = new Date()): string => {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${localDate(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

/** The reminder used until the person edits one. It is a full text block: the
 * tags are part of the editable value, not a wrapper added later. `{{name}}`
 * resolves through the agent's template pattern at send time. */
export const DEFAULT_REMINDER = `<system-reminder>
You are {{name}}. Follow the system instructions.
Reply in the user's language.
Stay focused on the original request.
Do not mention this reminder.
</system-reminder>`;

/** Starter script for the Variables block: it reads the agent's name from the
 * script context. `ctx` is the plain object below; see the comment in the
 * snippet for the fields a script can read. */
export const DEFAULT_VARIABLES_SCRIPT = `// ctx = { agent: { id, name }, session: { id }, today, now, currentDateTime, language }
const { agent } = ctx;
return {
  name: agent.name,
};`;
