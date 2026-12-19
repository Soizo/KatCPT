/** Prepare a message's text for read-aloud. Markdown is stripped to speakable
 * prose locally (any language, free); math becomes natural language — the
 * Speech Rule Engine for languages it speaks, a helper model for Chinese /
 * Japanese / Korean. Fenced code, images, raw HTML and emoji are dropped;
 * punctuation is left to the TTS engine. */

import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import katex from "katex";
import { generateText } from "ai";
import { remarkInlineMath } from "./remark-inline-math";
import { modelFor, resolveModel } from "./model-run";
import { readPrefs, type ModelSelection } from "./user-data";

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

/** The conversation's script: CJK goes to the helper model, everything else to
 * SRE (English math for now; finer locale detection can come later). */
const detectLang = (text: string): "en" | "zh" | "ja" | "ko" => {
  if (/[\u3040-\u30ff]/.test(text)) return "ja";
  if (/[\uac00-\ud7af]/.test(text)) return "ko";
  if (/[\u4e00-\u9fff]/.test(text)) return "zh";
  return "en";
};

const LANG_NAME: Record<string, string> = {
  zh: "Chinese",
  ja: "Japanese",
  ko: "Korean",
};

let srePromise: Promise<{ toSpeech: (expr: string) => string }> | null = null;
const loadSre = () => {
  srePromise ??= (async () => {
    const mod = await import("speech-rule-engine");
    const sre = mod.default ?? mod;
    await sre.setupEngine({ domain: "clearspeak", locale: "en" });
    await sre.engineReady();
    return sre;
  })();
  return srePromise;
};

/** KaTeX (already bundled) turns LaTeX into MathML; SRE speaks the MathML. */
const mathViaSre = async (spans: readonly MathSpan[]): Promise<string[]> => {
  const sre = await loadSre();
  return spans.map((span) => {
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
};

/** For languages SRE cannot speak, one batched model call converts every formula
 * to natural spoken language. */
const mathViaModel = async (
  spans: readonly MathSpan[],
  lang: string,
  selection: ModelSelection,
  signal?: AbortSignal,
): Promise<string[]> => {
  const slash = selection.value.indexOf("/");
  const { provider, modelId, key } = await resolveModel({
    providerId: selection.value.slice(0, slash),
    modelId: selection.value.slice(slash + 1),
    ...(selection.effort ? { reasoningEffort: selection.effort } : {}),
  });
  const { text } = await generateText({
    model: modelFor(provider, modelId, key),
    system: `You convert LaTeX math formulas into natural spoken ${
      LANG_NAME[lang] ?? lang
    }. Reply with ONLY a JSON array of strings, one per formula, in the same order. No markdown, no explanation.`,
    prompt: JSON.stringify(spans.map((span) => span.latex)),
    ...(signal ? { abortSignal: signal } : {}),
  });
  const parsed: unknown = JSON.parse(
    text.replace(/^```(?:json)?\s*|\s*```$/g, "").trim(),
  );
  if (!Array.isArray(parsed)) throw new Error("Unexpected math speech reply");
  return spans.map((span, index) => String(parsed[index] ?? span.latex));
};

const EMOJI =
  /\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u200D|\uFE0F|\u20E3/gu;

/** Strip markdown, speak the math, drop emoji, collapse whitespace. */
export const prepareSpeechText = async (
  raw: string,
  signal?: AbortSignal,
): Promise<string> => {
  if (!raw.trim()) return "";
  const segments: Segment[] = [];
  walk(processor.parse(raw) as Node, segments);

  const mathSpans = segments.flatMap((s) =>
    s.kind === "math" ? [s.span] : [],
  );
  let mathSpeech: string[] = [];
  if (mathSpans.length) {
    const prose = segments
      .map((s) => (s.kind === "text" ? s.value : ""))
      .join("");
    const lang = detectLang(prose);
    const selection = readPrefs().services.speech.model;
    if (lang === "en" || !selection) {
      mathSpeech = await mathViaSre(mathSpans);
    } else {
      try {
        mathSpeech = await mathViaModel(mathSpans, lang, selection, signal);
      } catch {
        mathSpeech = await mathViaSre(mathSpans);
      }
    }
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
  return out;
};
