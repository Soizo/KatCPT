/** Prepare a message's text for read-aloud locally. Markdown is stripped to
 * prose; math uses the lazy Speech Rule Engine with an English SRE fallback
 * when a detected locale has no rules. Fenced code, images, raw HTML and emoji
 * are dropped; punctuation is left to the TTS engine. */

import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import katex from "katex";
import { franc } from "franc";
import { remarkInlineMath } from "./remark-inline-math";

type Node = { type: string; value?: string; children?: Node[] };
type MathSpan = { latex: string; display: boolean };
type Segment =
  { kind: "text"; value: string } | { kind: "math"; span: MathSpan };

const processor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkMath)
  .use(remarkInlineMath);

const walkChildren = (node: Node, segments: Segment[]) => {
  for (const child of node.children ?? []) walk(child, segments);
};

/** Flatten mdast to speakable segments. Emphasis, links (label only), headings
 * and lists unwrap to their text; fenced code, images and raw HTML vanish;
 * math nodes become spans converted later. */
const walk = (node: Node, segments: Segment[]) => {
  switch (node.type) {
    case "text":
    case "inlineCode":
      segments.push({ kind: "text", value: node.value ?? "" });
      return;
    case "code":
    case "image":
    case "html":
      return;
    case "math":
      segments.push({
        kind: "math",
        span: { latex: node.value ?? "", display: true },
      });
      return;
    case "inlineMath":
      segments.push({
        kind: "math",
        span: { latex: node.value ?? "", display: false },
      });
      return;
    case "break":
      segments.push({ kind: "text", value: "\n" });
      return;
    case "paragraph":
    case "heading":
      walkChildren(node, segments);
      segments.push({ kind: "text", value: "\n" });
      return;
    case "list":
      for (const item of node.children ?? []) {
        walk(item, segments);
        segments.push({ kind: "text", value: "\n" });
      }
      return;
    case "table":
      for (const row of node.children ?? []) {
        const cells = (row.children ?? []).map((cell) => {
          const inner: Segment[] = [];
          walkChildren(cell, inner);
          return inner
            .map((s) => (s.kind === "text" ? s.value : ""))
            .join("")
            .trim();
        });
        segments.push({ kind: "text", value: `${cells.join(", ")}\n` });
      }
      return;
    default:
      walkChildren(node, segments);
  }
};

/** franc reports ISO 639-3; SRE locales are ISO 639-1. This only translates the
 * code — whether SRE actually speaks the locale is checked at runtime, so an
 * unmapped or unsupported language falls back to SRE English. */
const SRE_LOCALE: Record<string, string> = {
  eng: "en",
  afr: "af",
  cat: "ca",
  dan: "da",
  deu: "de",
  ger: "de",
  spa: "es",
  fra: "fr",
  fre: "fr",
  hin: "hi",
  ita: "it",
  kor: "ko",
  nob: "nb",
  nno: "nn",
  swe: "sv",
  cmn: "zh",
  zho: "zh",
  jpn: "ja",
};

type Sre = {
  setupEngine: (f: Record<string, string>) => Promise<unknown>;
  engineReady: () => Promise<unknown>;
  engineSetup: () => { locale: string };
  toSpeech: (expr: string) => string;
};

let srePromise: Promise<Sre> | null = null;
const loadSre = (): Promise<Sre> => {
  srePromise ??= (async () => {
    const mod = await import("speech-rule-engine");
    const sre = (mod.default ?? mod) as unknown as Sre;
    await sre.engineReady();
    return sre;
  })();
  return srePromise;
};

/** KaTeX (already bundled) turns LaTeX into MathML; SRE speaks the MathML.
 * `supported` is false when SRE has no rules for the locale. */
const mathViaSre = async (
  spans: readonly MathSpan[],
  locale: string,
): Promise<{ supported: boolean; speech: string[] }> => {
  const sre = await loadSre();
  await sre.setupEngine({ domain: "clearspeak", locale });
  await sre.engineReady();
  if (sre.engineSetup().locale !== locale)
    return { supported: false, speech: [] };
  const speech = spans.map((span) => {
    try {
      const html = katex.renderToString(span.latex, {
        output: "mathml",
        throwOnError: false,
        displayMode: span.display,
      });
      const mml = html.match(/<math[\s\S]*?<\/math>/)?.[0];
      return mml ? sre.toSpeech(mml) : span.latex;
    } catch {
      return span.latex;
    }
  });
  return { supported: true, speech };
};

const EMOJI =
  /\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u200D|\uFE0F|\u20E3/gu;

/** Prepared text cached by raw text. Bounded; cleared with audio cache. */
const textCache = new Map<string, string>();
const TEXT_CACHE_MAX = 100;
export const clearSpeechTextCache = (): void => {
  textCache.clear();
};

/** Strip markdown, speak the math, drop emoji, collapse whitespace. */
export const prepareSpeechText = async (raw: string): Promise<string> => {
  if (!raw.trim()) return "";
  const cacheKey = raw;
  const cached = textCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const segments: Segment[] = [];
  walk(processor.parse(raw) as Node, segments);

  const mathSpans = segments.flatMap((s) =>
    s.kind === "math" ? [s.span] : [],
  );
  let mathSpeech: string[] = [];
  if (mathSpans.length) {
    const prose = segments
      .map((s) => (s.kind === "text" ? s.value : ""))
      .join("")
      .replace(/\s+/g, " ")
      .trim();
    const locale = SRE_LOCALE[franc(prose)];
    const sre = locale ? await mathViaSre(mathSpans, locale) : null;
    mathSpeech = sre?.supported
      ? sre.speech
      : (await mathViaSre(mathSpans, "en")).speech;
  }

  let index = 0;
  let out = segments
    .map((s) => (s.kind === "text" ? s.value : (mathSpeech[index++] ?? "")))
    .join("");
  out = out
    .replace(EMOJI, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
  if (textCache.size >= TEXT_CACHE_MAX)
    textCache.delete(textCache.keys().next().value as string);
  textCache.set(cacheKey, out);
  return out;
};
