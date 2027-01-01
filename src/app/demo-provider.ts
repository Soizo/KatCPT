import { customProvider, simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import type { WebSearchResult } from "@/components/assistant-ui/elements/web-search";
import { DEMO } from "./defaults";

/** Fixtures for the demo's offline search; the real tool calls Exa. */
export const DEMO_SEARCH_RESULTS: WebSearchResult[] = [
  {
    title: "Persisting composer state across threads",
    domain: "assistant-ui.com",
  },
  { title: "Draft autosave patterns in chat UIs", domain: "patterns.dev" },
  { title: "Streaming tool results into chat", domain: "vercel.com" },
];

const DEMO_QUERY = "assistant-ui draft persistence";
const INTRO = "Let me look that up.";
const OUTRO =
  "Each source above landed as the search read it. This showcase uses sample data — a real search provider comes later.";

/** The markdown showcase replies, in the same six flavours as before. */
const REPLIES = [
  `## Markdown overview

This reply exercises **bold**, *italic*, ~~strikethrough~~ and \`inline code\`.

### Lists

- Unordered item one
- Unordered item two
  - A nested child

1. First step
2. Second step
3. Third step

> Blockquotes look like this — useful for callouts and asides.

---

That horizontal rule above separates sections. [Links](https://www.assistant-ui.com) render too.`,

  `## Comparison table

| Feature | Status | Notes |
| --- | :---: | --- |
| Headings | ✅ | h1 through h6 |
| Tables | ✅ | with alignment |
| Code blocks | ✅ | copy button included |
| KaTeX | ✅ | inline and display |
| Mermaid | ✅ | diagrams from fences |

> Tables come from remark-gfm, which is enabled by default.`,

  `## Code block

Here is a fenced TypeScript block with a language label and copy button:

\`\`\`ts
type Stream = AsyncGenerator<string>;

async function* tokens(source: Stream): Stream {
  for await (const chunk of source) {
    yield chunk.trim();
  }
}
\`\`\`

Inline mentions like \`tokens()\` stay in monospace with a subtle background.`,

  `## Math rendering

Inline math such as $a^2 + b^2 = c^2$ sits inside the sentence, while display math gets its own centered block:

$$
\\frac{\\partial u}{\\partial t} = \\alpha \\nabla^2 u
$$

Matrices work as well: $\\begin{pmatrix} 1 & 0 \\\\ 0 & 1 \\end{pmatrix}$.`,

  `## Sequence diagram

\`\`\`mermaid
sequenceDiagram
  participant U as User
  participant A as App
  participant M as Model
  U->>A: Send message
  A->>M: Stream request
  M-->>A: Tokens
  A-->>U: Rendered markdown
\`\`\`

The fence above becomes a diagram once it finishes streaming.`,

  `## Task list

- [x] Wire up KaTeX
- [x] Wire up Mermaid
- [ ] Try syntax highlighting
- [ ] Ship it

Nested emphasis also works: ***bold and italic together***, and footnotes are a GFM extra we have not enabled.`,

  `## Wide and narrow tables

Escaped pipes \\| and \`code \\| inside\` stay in one cell:

| Tiny | Wide column with a deliberately long unbroken token supercalifragilisticexpialidocious0123456789ABCDEF | A | B | C | D | E | F |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| a\\|b | \`x \\| y\` and **bold \\| escaped** | 1 | 2 | 3 | 4 | 5 | 6 |
| 中文单元格自动换行测试，看看在窄列里表现如何 | https://example.com/a/very/long/path/that/keeps/going/and/going?query=1&other=2 | 9 | 8 | 7 | 6 | 5 | 4 |`,

  `## Unicode, emoji & bidi stress

Emoji sequences: 👨‍👩‍👧‍👦 🏳️‍🌈 🇨🇳 🫠 👍🏽 — combining marks: é vs é.

CJK 混排 with English and ١٢٣٤٥٦٧٨٩ and a long unbroken string:
x7f9a2b4c8d1e6f0a3b5c7d9e2f4a6b8c0d2e4f6a8b0c2e4f6a8b0c2e4f6a8b0c2e4

> مرحبا بالعالم — RTL text beside **English bold** and \`ltr-code()\` inline.
> > Nested quote level two with a nested list:
> > - first
> >   - second with ~~strike~~ and [link](https://example.com)`,

  `## Deep fences and long lines

Four backticks wrapping a nested fence:

\`\`\`\`md
Here is a literal fence inside markdown:
\`\`\`ts
const inside = true;
\`\`\`
\`\`\`\`

A minified-style line that must scroll horizontally rather than wrap:

\`\`\`
{"id":"01JXYZ","payload":[1,2,3,4,5,6,7,8,9,10],"data":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}
\`\`\`

An unlabelled fence and a diff:

\`\`\`
plain text with  leading   spaces
    and indentation
\`\`\`

\`\`\`diff
- const draft = localStorage.getItem("draft");
+ const draft = await userData.readDraft();
\`\`\``,

  `## Math and delimiter traps

Currency like $5 and $10 should stay prose, not math — whereas $x_1 + x_2 = 10$ is math.

Escaped dollar \\$100 and an inline sum $\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}$.

A block matrix with delimiters:

$$
\\begin{bmatrix} 1 & 2 & 3 \\\\ 4 & 5 & 6 \\\\ 7 & 8 & 9 \\end{bmatrix}
\\begin{pmatrix} x \\\\ y \\\\ z \\end{pmatrix}
=

\\begin{pmatrix} x + 2y + 3z \\\\ 4x + 5y + 6z \\\\ 7x + 8y + 9z \\end{pmatrix}
$$`,

  `## Links, images & raw HTML

Reference-style [assistant-ui][aui] and bare https://example.com autolink check.

[aui]: https://www.assistant-ui.com

An image with alt text and a deliberately broken one (tests the fallback):

![KatCPT placeholder](https://placehold.co/320x120/png)

![broken image alt text](https://invalid.example/does-not-exist.png)

Raw HTML should be escaped or sanitized rather than executed: <b>bold tag</b> <script>alert(1)</script>`,
];

const REASONING_TEXT =
  "The user triggered a reasoning fixture. I should emit reasoning blocks before the answer text so the fold panel and streaming state can be inspected.";

const REASONING_REPLY = `## Reasoning stream fixture

Reasoning deltas arrived before this answer block, so the collapsible reasoning section above has real content while the reply streams normally.`;

/** Small enough to feel streamed, big enough not to wait forever. */
const CHUNK_CHARS = 12;
const CHUNK_DELAY_MS = 10;

type DemoOptions = Parameters<MockLanguageModelV4["doStream"]>[0];

const DEMO_USAGE = {
  inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 0, text: 0, reasoning: 0 },
};

const finishPart = (
  reason: "stop" | "tool-calls",
): LanguageModelV4StreamPart => ({
  type: "finish",
  usage: DEMO_USAGE,
  finishReason: { unified: reason, raw: reason },
});

let textSeq = 0;

const textParts = (
  text: string,
  chunkSize?: number,
): LanguageModelV4StreamPart[] => {
  const id = `demo-text-${++textSeq}`;
  // Keep large JSON dumps streaming for a few seconds rather than a minute.
  const step = chunkSize ?? Math.max(CHUNK_CHARS, Math.ceil(text.length / 400));
  const parts: LanguageModelV4StreamPart[] = [
    { type: "stream-start", warnings: [] },
    { type: "text-start", id },
  ];
  for (let i = 0; i < text.length; i += step)
    parts.push({
      type: "text-delta",
      id,
      delta: text.slice(i, i + step),
    });
  parts.push({ type: "text-end", id });
  return parts;
};

const REMINDER_PART_RE =
  /^\s*<[\w:-]*reminder(?:\s[^>]*)?>[\s\S]*?<\/[\w:-]*reminder>\s*$/i;

/** User-authored text only: toModelMessages appends the agent's reminder as a
 * separate trailing text part (after attachments), which must not leak into
 * keyword matching or echoes. Multiple text parts join with newlines. */
const latestUserText = (prompt: DemoOptions["prompt"]): string | undefined => {
  for (let i = prompt.length - 1; i >= 0; i--) {
    const message = prompt[i];
    if (message.role !== "user") continue;
    const joined = message.content
      .flatMap((part) =>
        part.type === "text" &&
        !REMINDER_PART_RE.test(part.text) &&
        !part.text.startsWith("[attachment id=")
          ? [part.text]
          : [],
      )
      .join("\n");
    return joined
      .replace(/<[\w:-]*reminder\b[^>]*>[\s\S]*?<\/[\w:-]*reminder>/gi, "")
      .trim();
  }
  return undefined;
};

const reasoningParts = (text: string): LanguageModelV4StreamPart[] => {
  const id = "demo-reasoning";
  const parts: LanguageModelV4StreamPart[] = [{ type: "reasoning-start", id }];
  for (let i = 0; i < text.length; i += CHUNK_CHARS)
    parts.push({
      type: "reasoning-delta",
      id,
      delta: text.slice(i, i + CHUNK_CHARS),
    });
  parts.push({ type: "reasoning-end", id });
  return parts;
};

/** Only a trailing tool message is a tool-continuation step; older settled
 * searches in history must not hijack a brand-new user request. */
const trailingToolResults = (prompt: DemoOptions["prompt"]) => {
  const last = prompt.at(-1);
  if (last?.role !== "tool") return [];
  return last.content.filter((part) => part.type === "tool-result");
};

const hasSettledSearch = (prompt: DemoOptions["prompt"]): boolean =>
  trailingToolResults(prompt).some((part) => part.toolName === "web_search");

const hasWebSearch = (options: DemoOptions): boolean =>
  options.tools?.some((entry) => entry.name === "web_search") ?? false;

const SAMPLE_PNGS = [
  "iVBORw0KGgoAAAANSUhEUgAAAKAAAABgCAIAAAAVRe7OAAAArElEQVR42u3RAQ0AAAjDsLtDCP41gAMEkCZTsGa69LhYAFiABViABViABRiwAAuwAAuwAAswYAEWYAEWYAEWYAEGLMACLMACLMACDFiABViABViABRiwAAuwAAuwAAuwAAMWYAEWYAEWYAEGLMACLMACLMACDNgFwAIswAIswAIswIAFWIAFWIAFWIABC7AAC7AAC7AACzBgARZgARZgARZgwAIswAIswAKsqwWWkaHOkiO3fQAAAABJRU5ErkJggg==",
  "iVBORw0KGgoAAAANSUhEUgAAAKAAAABgCAIAAAAVRe7OAAAAq0lEQVR42u3RAQ0AAAjDsEtEIk7BAQJIkylYUz16XCwALMACLMACLMACDFiABViABViABRiwAAuwAAuwAAuwAAMWYAEWYAEWYAEGLMACLMACLMACDFiABViABViAAQuwAAuwAAuwAAMWYAEWYAEWYAEG7AJgARZgARZgARZgwAIswAIswAIswIAFWIAFWIAFWIAFGLAAC7AAC7AACzBgARZgARZgAdbVAqVLCs2jrghTAAAAAElFTkSuQmCC",
  "iVBORw0KGgoAAAANSUhEUgAAAKAAAABgCAIAAAAVRe7OAAAArElEQVR42u3RAQ0AAAjDsOtECRKRhQMEkCZTsKam9bhYAFiABViABViABRiwAAuwAAuwAAswYAEWYAEWYAEWYAEGLMACLMACLMACDFiABViABViABRiwAAuwAAuwAAuwAAMWYAEWYAEWYAEGLMACLMACLMACDNgFwAIswAIswAIswIAFWIAFWIAFWIABC7AAC7AAC7AACzBgARZgARZgARZgwAIswAIswAKsqwUWlh2hESlZIgAAAABJRU5ErkJggg==",
];

const svgCardUri = (label: string, bg: string, fg: string): string =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="280" viewBox="0 0 640 280"><rect width="640" height="280" rx="24" fill="${bg}"/><circle cx="540" cy="70" r="44" fill="${fg}" opacity="0.25"/><text x="40" y="150" font-family="sans-serif" font-size="30" fill="${fg}">${label}</text></svg>`,
  )}`;

const remoteImageUrls = (): string[] => {
  const seed = int(1, 9999);
  const bg = pick(["e11d48", "2563eb", "059669", "7c3aed", "ea580c"]);
  return [
    `https://picsum.photos/seed/${seed}/640/360`,
    `https://placehold.co/640x320/${bg}/ffffff.png?text=Showcase+${seed}`,
  ];
};

const imageReplyBody = (): string => {
  const remote = remoteImageUrls();
  return `## Image output

A mix of image sources and transports: native \`file\` stream parts (attached), remote \`https:\` URLs, and inline SVG/PNG data URIs.

### Remote HTTPS photo & placeholder

![Seeded photo ${Math.random().toString(36).slice(2, 6)}](${remote[0]})

![HTTPS placeholder](${remote[1]})

### Inline SVG data URI

![Vector badge](${svgCardUri(pick(["Vector SVG", "几何色卡", "Inline Card"]), "#111827", "#f9fafb")})

### Inline PNG data URI

![Coral PNG](data:image/png;base64,${SAMPLE_PNGS[0]})

![Blue PNG](data:image/png;base64,${SAMPLE_PNGS[1]})`;
};

const SLOW_REPLY = `## Slow stream fixture

Each chunk here is tiny and paced with a long delay, so you can watch partial Markdown formatting settle while it arrives.

- **Bold** and *italic* span across chunk boundaries.
- Inline \`code\` and $e^{i\\pi} + 1 = 0$ arrive mid-stream.
- Links like [assistant-ui](https://www.assistant-ui.com) assemble token by token.

> If you stop generation mid-way, the partial text above should stay coherent.

\`\`\`ts
export const pacing = { chunkChars: 3, delayMs: 50 };
\`\`\`

The closing sentence finishes the slow stream cleanly.`;

const FAST_REPLY = `## Fast stream burst

This response jumps out in large chunks with almost no inter-chunk delay — closer to a cached or non-streaming endpoint.

${REPLIES[1]}`;

const MARKDOWN_MEGA = `# H1 · Markdown kitchen sink

## H2 · Inline & block basics

### H3 · Emphasis, code and links

Plain paragraph with **bold**, *italic*, ***both***, ~~strike~~, \`inline()\` code, H~2~O-ish escapes, a [link](https://www.assistant-ui.com "title"), and an autolink https://example.com.

#### H4 · Lists & quotes

##### H5 · Deep heading

###### H6 · Deep heading

1. Ordered item
   1. Nested ordered
2. Second item
   - [ ] Open task
   - [x] Done task

> Level one quote
> > Level two with **bold**
> > - quoted bullet

---

| Left | Center | Right |
| :--- | :---: | ---: |
| text | \`a\\|b\` | 123 |
| 中文换行测试内容 | [link](https://example.com) | 4.5 |

Inline math $a^2+b^2=c^2$ and block math:

$$
\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}
$$

\`\`\`python
def fib(n: int) -> int:
    return n if n < 2 else fib(n - 1) + fib(n - 2)
\`\`\`

\`\`\`mermaid
flowchart LR
  A[Prompt] --> B{Trigger?}
  B -- yes --> C[Fixture]
  B -- no --> D[Random]
\`\`\``;

const imageStreamPlan = (): StreamPlan => {
  const files: LanguageModelV4StreamPart[] = SAMPLE_PNGS.map((png) => ({
    type: "file",
    mediaType: "image/png",
    data: { type: "data", data: png },
  }));
  return {
    chunks: [...textParts(imageReplyBody()), ...files, finishPart("stop")],
    chunkDelayInMs: 5,
  };
};

const PYTHON_DEMO_CODE = `import numpy as np
import matplotlib.pyplot as plt

x = np.linspace(0, 4 * np.pi, 200)
y = np.sin(x) * np.exp(-x / 10)
plt.figure(figsize=(6, 3))
plt.plot(x, y, label="damped sin(x)")
plt.title("KatCPT showcase signal")
plt.xlabel("t")
plt.legend()
plt.tight_layout()
print(f"samples={len(x)}, peak={float(y.max()):.4f}")`;

let toolSeq = 0;

const multiToolCallParts = (
  calls: { toolName: string; input: Record<string, unknown> }[],
): LanguageModelV4StreamPart[] => {
  const parts: LanguageModelV4StreamPart[] = [
    { type: "stream-start", warnings: [] },
  ];
  for (const call of calls) {
    const toolCallId = `demo-${call.toolName}-${Date.now().toString(36)}-${++toolSeq}`;
    const json = JSON.stringify(call.input);
    parts.push(
      { type: "tool-input-start", id: toolCallId, toolName: call.toolName },
      { type: "tool-input-delta", id: toolCallId, delta: json },
      { type: "tool-input-end", id: toolCallId },
      { type: "tool-call", toolCallId, toolName: call.toolName, input: json },
    );
  }
  parts.push(finishPart("tool-calls"));
  return parts;
};

const toolCallParts = (
  toolName: string,
  input: Record<string, unknown>,
): LanguageModelV4StreamPart[] => multiToolCallParts([{ toolName, input }]);

/** Minimal schema-shaped dummy arguments for generic `tool` triggers. */
const sampleInput = (
  toolName: string,
  schema: unknown,
): Record<string, unknown> => {
  if (toolName === "python") return { code: PYTHON_DEMO_CODE };
  if (toolName === "web_search") return { query: DEMO_QUERY };
  const build = (node: unknown, depth: number, key = ""): unknown => {
    if (!node || typeof node !== "object" || depth > 4) return "sample";
    const s = node as Record<string, unknown>;
    if (Array.isArray(s.enum) && s.enum.length > 0) return s.enum[0];
    if (s.type === "object" || s.properties) {
      const props = (s.properties ?? {}) as Record<string, unknown>;
      const keys = (
        Array.isArray(s.required) ? s.required : Object.keys(props)
      ).slice(0, 5) as string[];
      return Object.fromEntries(
        keys.map((k) => [k, build(props[k], depth + 1, k)]),
      );
    }
    if (s.type === "integer" || s.type === "number") return 1;
    if (s.type === "boolean") return true;
    if (s.type === "array") return [];
    if (/url|href/i.test(key)) return "https://example.com";
    if (/path|file/i.test(key)) return "README.md";
    return "showcase";
  };
  const result = build(schema, 0);
  return result && typeof result === "object" && !Array.isArray(result)
    ? (result as Record<string, unknown>)
    : {};
};

const collectImagePaths = (
  value: unknown,
  out = new Set<string>(),
): string[] => {
  if (typeof value === "string") {
    if (/\.(png|jpe?g|gif|webp|svg)$/i.test(value) && value.length < 300)
      out.add(
        value.startsWith("/workspace/")
          ? value
          : `/workspace/${value.replace(/^\.?\//, "")}`,
      );
  } else if (Array.isArray(value)) {
    value.forEach((item) => collectImagePaths(item, out));
  } else if (value && typeof value === "object") {
    Object.values(value).forEach((item) => collectImagePaths(item, out));
  }
  return [...out];
};

const unwrapToolOutput = (output: unknown): unknown => {
  if (output && typeof output === "object" && "value" in output)
    return (output as { value: unknown }).value;
  if (typeof output === "string") {
    try {
      return JSON.parse(output);
    } catch {
      return output;
    }
  }
  return output;
};

const toolFollowUp = (
  results: ReturnType<typeof trailingToolResults>,
): string => {
  const images = new Set<string>();
  const sections = results.map((part) => {
    const value = unwrapToolOutput(part.output);
    collectImagePaths(value, images);
    const rendered =
      typeof value === "string" ? value : JSON.stringify(value, null, 2);
    const clipped = (rendered ?? "").slice(0, 1500);
    return `### \`${part.toolName}\` result\n\n\`\`\`text\n${clipped || "(empty result)"}\n\`\`\``;
  });
  const imageBlocks = [...images].map((path) => `![Workspace output](${path})`);
  return `## Tool run finished\n\nExecuted tool(s) returned control to the model, and this final answer ends the tool loop.\n\n${sections.join("\n\n")}${imageBlocks.length ? `\n\n### Referenced workspace images\n\n${imageBlocks.join("\n\n")}` : ""}`;
};

/** JSON view of everything passed to doStream. Binary parts and huge base64
 * payloads are summarized so the dump stays readable and streamable. */
const promptDump = (options: DemoOptions): string => {
  const { abortSignal: _abortSignal, ...rest } = options;
  void _abortSignal;
  const seen = new WeakSet<object>();
  const json = JSON.stringify(
    rest,
    (_key, value: unknown) => {
      if (typeof value === "string" && value.length > 2000)
        return `${value.slice(0, 2000)}… [truncated, ${value.length} chars total]`;
      if (value instanceof Uint8Array)
        return `[Uint8Array ${value.byteLength} bytes]`;
      if (value instanceof ArrayBuffer)
        return `[ArrayBuffer ${value.byteLength} bytes]`;
      if (value && typeof value === "object") {
        if (seen.has(value)) return "[circular]";
        seen.add(value);
      }
      return value;
    },
    2,
  );
  return `## Model input dump

Everything this \`doStream\` call received (\`prompt\` with system/user/assistant/tool messages, \`tools\` schemas, \`toolChoice\`, \`responseFormat\`, sampling settings). Strings over 2,000 chars and binary blobs are summarized:

\`\`\`json
${json}
\`\`\``;
};

const environmentDump = (): string => {
  const nav = typeof navigator === "undefined" ? undefined : navigator;
  const win = typeof window === "undefined" ? undefined : window;
  const intl = Intl.DateTimeFormat().resolvedOptions();
  const envVars = Object.fromEntries(
    Object.entries(import.meta.env).filter(
      ([key]) =>
        key.startsWith("VITE_") ||
        ["DEV", "PROD", "MODE", "BASE_URL"].includes(key),
    ),
  );
  const snapshot = {
    capturedAt: new Date().toISOString(),
    runtime: {
      href: win?.location.href,
      mode: import.meta.env.MODE,
      dev: import.meta.env.DEV,
      viteEnv: envVars,
      tauriInternalsPresent: Boolean(
        win && "__TAURI_INTERNALS__" in (win as object),
      ),
    },
    navigator: nav
      ? {
          userAgent: nav.userAgent,
          language: nav.language,
          languages: nav.languages,
          platform: nav.platform,
          vendor: nav.vendor,
          hardwareConcurrency: nav.hardwareConcurrency,
          deviceMemory: (nav as Navigator & { deviceMemory?: number })
            .deviceMemory,
          maxTouchPoints: nav.maxTouchPoints,
          onLine: nav.onLine,
          cookieEnabled: nav.cookieEnabled,
        }
      : null,
    display: win
      ? {
          innerWidth: win.innerWidth,
          innerHeight: win.innerHeight,
          devicePixelRatio: win.devicePixelRatio,
          screen: win.screen
            ? {
                width: win.screen.width,
                height: win.screen.height,
                availWidth: win.screen.availWidth,
                availHeight: win.screen.availHeight,
                colorDepth: win.screen.colorDepth,
              }
            : null,
          prefersDark: win.matchMedia?.("(prefers-color-scheme: dark)").matches,
          prefersReducedMotion: win.matchMedia?.(
            "(prefers-reduced-motion: reduce)",
          ).matches,
        }
      : null,
    intl: {
      locale: intl.locale,
      timeZone: intl.timeZone,
      timeZoneOffsetMinutes: new Date().getTimezoneOffset(),
    },
  };
  return `## Environment snapshot

What the browser/webview context running the demo model can observe (the model itself only sees the dump above, not this machine state — this fixture reads it locally for testing):

\`\`\`json
${JSON.stringify(snapshot, null, 2)}
\`\`\``;
};

const pick = <T>(items: readonly T[]): T =>
  items[Math.floor(Math.random() * items.length)]!;
const int = (min: number, max: number): number =>
  min + Math.floor(Math.random() * (max - min + 1));
const chance = (p: number): boolean => Math.random() < p;

const PYTHON_SCRIPTS = [
  PYTHON_DEMO_CODE,
  `import math
import matplotlib.pyplot as plt
import random

random.seed(${int(1, 999)})
xs = [random.uniform(-1, 1) for _ in range(600)]
ys = [random.uniform(-1, 1) for _ in range(600)]
inside = [x*x + y*y <= 1 for x, y in zip(xs, ys)]
plt.figure(figsize=(4, 4))
plt.scatter(xs, ys, c=["#2a9d8f" if ok else "#e76f51" for ok in inside], s=6)
plt.title("Monte Carlo pi")
plt.gca().set_aspect("equal")
pi_est = 4 * sum(inside) / len(xs)
print(f"pi ~ {pi_est:.4f} (error {abs(pi_est - math.pi):.4f})")`,
  `import matplotlib.pyplot as plt

labels = ["alpha", "beta", "gamma", "delta", "epsilon"]
values = [${int(10, 40)}, ${int(20, 60)}, ${int(30, 80)}, ${int(15, 55)}, ${int(25, 90)}]
plt.figure(figsize=(6, 3))
plt.bar(labels, values, color="#457b9d")
plt.title("Synthetic benchmark scores")
for i, v in enumerate(values):
    plt.text(i, v + 1, str(v), ha="center")
plt.tight_layout()
print("winner:", labels[values.index(max(values))], "max:", max(values))`,
];

type StreamPlan = {
  chunks: LanguageModelV4StreamPart[];
  chunkDelayInMs: number;
};

const reasoningStream = (): LanguageModelV4StreamPart[] => [
  { type: "stream-start", warnings: [] },
  ...reasoningParts(REASONING_TEXT),
  ...textParts(REASONING_REPLY).slice(1),
  finishPart("stop"),
];

const searchCall = (): LanguageModelV4StreamPart[] => [
  ...textParts(INTRO),
  // A couple of pings pace the pause before the call.
  { type: "ping" },
  { type: "ping" },
  ...toolCallParts("web_search", { query: DEMO_QUERY }).slice(1),
];

const TOPICS = [
  "深夜便利店的灯光",
  "潮汐池里的微型生态",
  "TypeScript 编译器原理",
  "火星沙尘暴与太阳能板",
  "宋代点茶与泡沫科学",
  "城市地下的菌丝网络",
  "猫为什么喜欢纸箱",
  "Rust 的所有权模型",
  "蒙特卡洛方法",
  "雨后柏油路的气味",
  "分布式共识与时钟漂移",
  "老式机械键盘的段落感",
];

const SUBJECTS = ["探测器", "样本", "节点", "批次", "信号", "菌群", "编译器"];

const CODE_SNIPPETS = [
  () => `\`\`\`ts
export function ${pick(["debounce", "throttle", "memoize", "chunk"])}<T>(items: readonly T[]) {
  return Array.from(new Set(items)).slice(0, ${int(3, 12)});
}
\`\`\``,
  () => `\`\`\`python
def ${pick(["collatz", "fib", "prime_sieve", "moving_avg"])}(n: int = ${int(4, 30)}) -> float:
    """Deterministic-ish demo helper."""
    return round(sum(range(n)) / max(n, 1), 2)
\`\`\``,
  () => `\`\`\`rust
fn main() {
    let xs: Vec<u32> = (0..${int(5, 20)}).collect();
    let total: u32 = xs.iter().filter(|x| x % 2 == 0).sum();
    println!("even sum = {total}");
}
\`\`\``,
  () => `\`\`\`sql
SELECT domain, COUNT(*) AS hits
FROM events
WHERE created_at > now() - interval '${int(1, 30)} days'
GROUP BY domain
ORDER BY hits DESC
LIMIT 5;
\`\`\``,
  () => `\`\`\`bash
for i in {1..${int(3, 8)}}; do
  printf "probe-%02d ok\\n" "$i"
done | tee probe.log
\`\`\``,
];

const FORMULAS = [
  `\\frac{${int(1, 9)}}{n} + \\sqrt{${int(2, 50)}}`,
  `\\sum_{k=1}^{${int(5, 99)}} k^2 = \\frac{n(n+1)(2n+1)}{6}`,
  `e^{i\\pi} + 1 = 0`,
  `\\nabla \\times \\mathbf{E} = -\\frac{\\partial \\mathbf{B}}{\\partial t}`,
];

const TONES = [
  "像深夜电台主持人一样，语气松弛、带一点冷幽默",
  "写成一则博物馆展签，克制、精确、带学术腔",
  "用武侠小说的笔法描写一件日常小事",
  "写成一份异常简洁的实验记录，带数据与结论",
  "用科幻短篇的开头来观察这个现象",
  "以宋代笔记小品文的语感写几句短章",
];

const SECTION_GENERATORS: ((topic: string) => string)[] = [
  (topic) =>
    `### ${topic}\n\n${pick(TONES)}地聊两句「${topic}」。` +
    `\n\n- 观察点 A：编号 **#${int(10, 99)}**，置信度 ${int(60, 99)}%\n- 观察点 B：\`${pick(["snapshot", "cache_hit", "retry_once"])}\` 状态正常\n- 备注：~~旧结论作废~~，新结论待验证`,
  () => {
    const cols = Array.from(
      { length: int(3, 6) },
      (_, i) => `${pick(SUBJECTS)} ${i + 1}`,
    );
    const rows = Array.from(
      { length: int(3, 7) },
      (_, r) =>
        `| ${r + 1} | ${cols.map(() => `${(Math.random() * 100).toFixed(1)}`).join(" | ")} |`,
    );
    return `### 随机采样矩阵\n\n| # | ${cols.join(" | ")} |\n| --- | ${cols.map(() => "---:").join(" | ")} |\n${rows.join("\n")}`;
  },
  () => pick(CODE_SNIPPETS)(),
  () =>
    `### 公式速记\n\n核心关系可以写成 $\\alpha = ${FORMULAS[0]}$，完整形式为：\n\n$$\n${pick(FORMULAS)}\n$$\n\n> 注意量纲一致，且在 $n \\to \\infty$ 时收敛。`,
  () => {
    const a = pick(["用户", "CLI", "客户端", "Worker"]);
    const b = pick(["调度器", "运行时", "存储层", "推理引擎"]);
    return `### 调用时序\n\n\`\`\`mermaid\nsequenceDiagram\n  participant A as ${a}\n  participant B as ${b}\n  A->>B: dispatch(job-${int(100, 999)})\n  B-->>A: ack (${int(1, 90)}ms)\n  A->>B: stream/chunk\n  B-->>A: done\n\`\`\``;
  },
  () =>
    `### 排障清单\n\n1. 复现最小输入（规模 ${int(10, 500)}）\n2. 检查 \`trace_id\` 是否贯穿日志\n   - 若缺失，打开 verbose 开关\n   - 若存在，对齐时间戳\n3. 对照下表定位：\n\n| 症状 | 可能原因 | 处理 |\n| --- | --- | --- |\n| 卡住不动 | 背压未释放 | 重启 consumer |\n| 偶发 502 | 上游抖动 | 指数退避重试 |`,
  () =>
    `### 字与形\n\n混合样本：「${pick(TOPICS)}」与 **${pick(["fuchsia", "cobalt", "vermilion", "ochre"])}** 并排。\n\n> 组合符测试：éêẽ · Emoji：${pick(["🦀", "🛰️", "🍜", "🪐", "🫧"])} · 长词：pneumonoultramicroscopicsilicovolcanoconiosis`,
  (topic) =>
    `### 旁白与引用\n\n> 「${topic}最迷人的地方，往往不在答案本身，而在你第一次意识到自己问错了问题。」\n>\n> —— 一段虚构的访谈记录（${int(1960, 2026)}）\n\n延伸读法：先读**结论**，再回头看方法，最后质疑前提。`,
  () =>
    `### 流程示意\n\n\`\`\`mermaid\nflowchart ${pick(["LR", "TD"])}\n  A[采集] --> B{过滤}\n  B -->|保留 ${int(50, 95)}%| C[聚合]\n  B -->|丢弃| D[归档]\n  C --> E[输出]\n\`\`\``,
];

const generatedGallery = (): string => {
  const sources = [
    `https://picsum.photos/seed/${int(1, 9999)}/640/360`,
    svgCardUri(`SVG #${int(10, 99)}`, "#1e293b", "#38bdf8"),
    `data:image/png;base64,${pick(SAMPLE_PNGS)}`,
    ...remoteImageUrls(),
  ];
  const count = int(2, 4);
  return (
    `## 混合画廊（${count} 张 · https / svg / png）\n\n` +
    Array.from(
      { length: count },
      (_, i) => `![混合图 ${i + 1}](${sources[i % sources.length]})`,
    ).join("\n\n")
  );
};

const composeReply = (input: string): string => {
  const topic = input.trim().slice(0, 40) || pick(TOPICS);
  const chosen: string[] = [];
  const pool = [...SECTION_GENERATORS];
  const count = int(2, 4);
  while (chosen.length < count && pool.length > 0) {
    const idx = Math.floor(Math.random() * pool.length);
    const [section] = pool.splice(idx, 1);
    chosen.push(section!(topic));
  }
  const header = chance(0.5)
    ? `## ${pick(["即兴观察", "测试切片", "样本报告", "随手拆解"])} · ${topic}`
    : `## ${pick(TOPICS)}`;
  const tail = chance(0.35)
    ? `\n\n---\n\n**TL;DR** — ${pick(["细节比直觉诚实。", "先跑起来，再谈优雅。", "边界情况才是主战场。"])}`
    : "";
  return `${header}\n\n${chosen.join("\n\n")}${tail}`;
};

const planStream = (options: DemoOptions): StreamPlan => {
  // A trailing tool message is the automatic continuation after execution;
  // summarize the results and stop instead of calling tools forever.
  const settledResults = trailingToolResults(options.prompt);
  if (settledResults.length > 0)
    return {
      chunks: [
        ...textParts(
          hasSettledSearch(options.prompt)
            ? OUTRO
            : toolFollowUp(settledResults),
        ),
        finishPart("stop"),
      ],
      chunkDelayInMs: CHUNK_DELAY_MS,
    };

  const input = latestUserText(options.prompt) ?? "";
  const lower = input.toLowerCase();
  const includesAny = (words: string[]) =>
    words.some((word) => lower.includes(word));
  const tools = options.tools ?? [];
  const hasTool = (name: string) => tools.some((t) => t.name === name);
  const text = (body: string, chunkDelayInMs = CHUNK_DELAY_MS): StreamPlan => ({
    chunks: [...textParts(body), finishPart("stop")],
    chunkDelayInMs,
  });

  // Keyword fixtures: matched by substring anywhere in the prompt.
  if (includesAny(["slow", "慢"]))
    return {
      chunks: [...textParts(SLOW_REPLY, 3), finishPart("stop")],
      chunkDelayInMs: 50,
    };
  if (includesAny(["fast", "快"]))
    return {
      chunks: [...textParts(FAST_REPLY, 200), finishPart("stop")],
      chunkDelayInMs: 0,
    };
  if (includesAny(["markdown", "md测试", "排版"])) return text(MARKDOWN_MEGA);
  if (includesAny(["image", "图片", "图像", "出图"])) return imageStreamPlan();
  if (includesAny(["python"])) {
    if (hasTool("python"))
      return {
        chunks: toolCallParts("python", { code: pick(PYTHON_SCRIPTS) }),
        chunkDelayInMs: 5,
      };
    return text(
      `## Python tool not mounted\n\nThe current agent does not expose the \`python\` tool to this run. Turn on the agent's **Python** tool switch and retry. Currently visible tools: ${tools.map((t) => `\`${t.name}\``).join(", ") || "(none)"}.`,
    );
  }
  if (includesAny(["tool", "工具", "execute"])) {
    const callable = tools.filter((t) => t.name !== "question");
    const chosen = callable[Math.floor(Math.random() * callable.length)];
    if (chosen)
      return {
        chunks: toolCallParts(
          chosen.name,
          sampleInput(
            chosen.name,
            chosen.type === "function" ? chosen.inputSchema : {},
          ),
        ),
        chunkDelayInMs: 5,
      };
    return text(
      "No callable tools are mounted on this run, so there is nothing to execute. Enable tools on the agent (for example Web Search or Python) and retry.",
    );
  }
  if (includesAny(["prompt", "input", "messages", "上下文"]))
    return text(promptDump(options));
  if (includesAny(["env", "environment", "环境"]))
    return text(environmentDump());
  if (includesAny(["reasoning", "思考"]))
    return {
      chunks: reasoningStream(),
      chunkDelayInMs: CHUNK_DELAY_MS,
    };
  if (lower.trimStart().startsWith("echo")) {
    // Strip only horizontal whitespace after `echo`, never its newline; turn
    // single newlines into GFM hard breaks so Markdown doesn't collapse lines.
    const raw =
      input.replace(/^[ \t]*echo(?:[ \t]+|[ \t]*\n[ \t]*)?/i, "") || input;
    return text(raw.replace(/([^\n])\n(?!\n)/g, "$1  \n"));
  }

  // No trigger keyword matched: weighted pool with procedural mashups,
  // reasoning, varied images and (when mounted) single or parallel tool calls.
  const textPlan = (body: string): StreamPlan => {
    const withReasoning = chance(0.22);
    const bodyParts = textParts(body, int(14, 42));
    return {
      chunks: withReasoning
        ? [
            { type: "stream-start", warnings: [] },
            ...reasoningParts(
              `Sketching an angle on ${pick(TOPICS)}; random seed notes: ${int(100, 999)}.`,
            ),
            ...bodyParts.slice(1),
            finishPart("stop"),
          ]
        : [...bodyParts, finishPart("stop")],
      chunkDelayInMs: int(4, 18),
    };
  };
  const pool: (() => StreamPlan)[] = [
    ...Array.from({ length: 7 }, () => () => textPlan(composeReply(input))),
    ...REPLIES.map((reply) => () => textPlan(reply)),
    () => textPlan(MARKDOWN_MEGA),
    () => ({
      chunks: reasoningStream(),
      chunkDelayInMs: int(4, 14),
    }),
    () => {
      // Vary image count and captions on random rolls while keeping native + inline.
      const base = imageStreamPlan();
      return chance(0.5) ? base : textPlan(generatedGallery());
    },
  ];
  if (hasTool("python"))
    pool.push(
      () => ({
        chunks: toolCallParts("python", { code: pick(PYTHON_SCRIPTS) }),
        chunkDelayInMs: 5,
      }),
      () => {
        // Parallel tool calls in one assistant step exercise multi-tool cards.
        const second = hasWebSearch(options)
          ? { toolName: "web_search", input: { query: DEMO_QUERY } }
          : { toolName: "python", input: { code: pick(PYTHON_SCRIPTS) } };
        return {
          chunks: multiToolCallParts([
            { toolName: "python", input: { code: pick(PYTHON_SCRIPTS) } },
            second,
          ]),
          chunkDelayInMs: 5,
        };
      },
    );
  // Keep mock web_search last so a deterministic Math.random → 0.99 lands here.
  if (hasWebSearch(options))
    pool.push(() => ({ chunks: searchCall(), chunkDelayInMs: CHUNK_DELAY_MS }));
  return pool[Math.floor(Math.random() * pool.length)]!();
};

const showcase = new MockLanguageModelV4({
  provider: DEMO.providerId,
  modelId: DEMO.modelId,
  doStream: async (options) => {
    const plan = planStream(options);
    return {
      stream: simulateReadableStream({
        chunks: plan.chunks,
        initialDelayInMs: 20,
        chunkDelayInMs: plan.chunkDelayInMs,
      }),
    };
  },
  // Background summaries use generateText; keep the demo usable off-stream.
  doGenerate: async () => ({
    content: [
      {
        type: "text",
        text: "## Objective\n- The demo conversation covered the chat UI, draft persistence and how search results arrive.",
      },
    ],
    finishReason: { unified: "stop", raw: "stop" },
    usage: DEMO_USAGE,
    warnings: [],
  }),
});

/** A normal provider, so the runtime no longer branches on the demo. */
export const demoProvider = customProvider({
  languageModels: { [DEMO.modelId]: showcase },
});

export const demoModel = (modelId: string) =>
  demoProvider.languageModel(modelId);
