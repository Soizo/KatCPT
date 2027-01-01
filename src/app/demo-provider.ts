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

const textParts = (text: string): LanguageModelV4StreamPart[] => {
  const id = "demo-text";
  // Keep large JSON dumps streaming for a few seconds rather than a minute.
  const step = Math.max(CHUNK_CHARS, Math.ceil(text.length / 400));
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

const latestUserText = (prompt: DemoOptions["prompt"]): string | undefined => {
  for (let i = prompt.length - 1; i >= 0; i--) {
    const message = prompt[i];
    if (message.role !== "user") continue;
    return message.content
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("");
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

/** A tool result from the prior step means the search already ran, so the
 * demo answers instead of calling again. */
const hasSettledSearch = (prompt: DemoOptions["prompt"]): boolean =>
  prompt.some(
    (message) =>
      message.role === "tool" &&
      message.content.some(
        (part) => part.type === "tool-result" && part.toolName === "web_search",
      ),
  );

const hasWebSearch = (options: DemoOptions): boolean =>
  options.tools?.some((entry) => entry.name === "web_search") ?? false;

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

const chunksFor = (options: DemoOptions): LanguageModelV4StreamPart[] => {
  if (hasSettledSearch(options.prompt))
    return [...textParts(OUTRO), finishPart("stop")];

  const input = latestUserText(options.prompt)?.trim();
  const command = input?.toLowerCase() ?? "";
  // Explicit fixture triggers make edge cases reproducible and beat echo.
  if (/^(prompt|input|messages|上下文)/i.test(command))
    return [...textParts(promptDump(options)), finishPart("stop")];
  if (/^(env|environment|环境)/i.test(command))
    return [...textParts(environmentDump()), finishPart("stop")];
  if (command.startsWith("reasoning"))
    return [
      { type: "stream-start", warnings: [] },
      ...reasoningParts(REASONING_TEXT),
      ...textParts(REASONING_REPLY).slice(1),
      finishPart("stop"),
    ];

  // Short single-line prompts echo verbatim, so markdown/unicode pasted into
  // the composer round-trips through the stream unchanged.
  if (input && input.length <= 120 && !input.includes("\n"))
    return [...textParts(input), finishPart("stop")];

  const canSearch = hasWebSearch(options);
  // Keep slot 0 reserved for the reasoning fixture only via explicit trigger.
  const slots = REPLIES.length + (canSearch ? 1 : 0);
  const pick = Math.min(Math.floor(Math.random() * slots), slots - 1);
  if (canSearch && pick === REPLIES.length)
    return [
      ...textParts(INTRO),
      // A couple of pings pace the pause before the call.
      { type: "ping" },
      { type: "ping" },
      {
        type: "tool-call",
        toolCallId: "demo-web-search",
        toolName: "web_search",
        input: JSON.stringify({ query: DEMO_QUERY }),
      },
      finishPart("tool-calls"),
    ];

  return [...textParts(REPLIES[pick]), finishPart("stop")];
};

const showcase = new MockLanguageModelV4({
  provider: DEMO.providerId,
  modelId: DEMO.modelId,
  doStream: async (options) => ({
    stream: simulateReadableStream({
      chunks: chunksFor(options),
      initialDelayInMs: 20,
      chunkDelayInMs: CHUNK_DELAY_MS,
    }),
  }),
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
