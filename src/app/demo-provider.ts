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
  "Each source above points to a different piece of the puzzle — draft autosave, persistence patterns and streaming updates.";

const REPLIES = [
  `## Ridge notes

At dawn the fog softened **the distant tree line** into a *pale wash of ink*. The mud on my boots ~~still hadn't dried~~, and a scrap of paper in my pocket read \`ridge-07\`.

### Along the trail

- Moss on the leeward slope twice as thick as on the sunny side
- The creek growing noticeably louder past the bend
  - A bleached cedar trunk wedged beneath the footbridge

1. Refill the bottle at the tea stall
2. Follow the old boardwalk north
3. Reach the village before dusk

> A trail remembers no one's name, though the grass remembers whose boots passed in the rain.

---

By afternoon the cloud shadows ran low across the valley, like pages from a [field atlas](https://www.assistant-ui.com).`,

  `## Cupping three coffees

| Origin | Roast | Tasting notes |
| --- | :---: | --- |
| Yirgacheffe | Light ✅ | Jasmine, bergamot finish |
| Colombian Geisha | Medium-light ✅ | White peach, citrus zest |
| Mandheling | Dark | Dark chocolate, cedar |

> Around 92°C the acidity softens and the sweetness comes forward.`,

  `## A small stream helper

Passing fragments from one queue to another feels a lot like a relay race:

\`\`\`ts
type Stream = AsyncGenerator<string>;

async function* roundRobin(source: Stream): Stream {
  for await (const chunk of source) {
    yield chunk.trim();
  }
}
\`\`\`

Call \`roundRobin(source)\` whenever a pipeline needs tidy pieces of text.`,

  `## How heat travels along an iron bar

Dip one end of a rod into boiling water and temperature spreads by conduction. Geometry gives us $a^2 + b^2 = c^2$, while time belongs to partial differential equations:

$$
\\frac{\\partial u}{\\partial t} = \\alpha \\nabla^2 u
$$

A single discrete diffusion step can be written with a simple matrix like $\\begin{pmatrix} 1 & 0 \\\\ 0 & 1 \\end{pmatrix}$.`,

  `## The journey of a postcard

\`\`\`mermaid
sequenceDiagram
  participant U as Sender
  participant A as Corner postbox
  participant M as Sorting depot
  U->>A: Drop a stamped card
  A->>M: Overnight van transfer
  M-->>A: Morning delivery round
  A-->>U: Lands on the doormat
\`\`\`

Between the postbox and the doormat, an ordinary letter usually spends two nights on the road.`,

  `## The last weekend before moving

- [x] Vacuum-bag the winter quilts
- [x] Repot the balcony plants
- [ ] Cancel the old broadband line
- [ ] Have dinner with the neighbors

***The hardest thing to leave*** is the breeze that slips through the kitchen window at six in the evening.`,

  `## The cobbler's price board

Brass keys priced in pairs with \\| marks (for example, A\\|B) and \`x \\| y\` notation kept verbatim:

| Service | Price | A | B | C | D | E | F |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Brass key a\\|b | 15 | 1 | 2 | 3 | 4 | 5 | 6 |
| Umbrella rib | 20 | 9 | 8 | 7 | 6 | 5 | 4 |`,

  `## Signs and voices on the corner

Stickers by the door read like small celebrations: 👨‍👩‍👧‍👦 🏮 🫖 👍🏽, beside a child's careful letters é and é.

Shopfronts mix scripts without fuss: 漢字 alongside English and ١٢٣٤٥٦٧٨٩, plus an old phone string x7f9a2b4c8d1e6f0a3b5c7d9e2f4a6b8c0d2e4f6a8b0c2e4f6a8b0c2e4f6a8b0c2e4.

> مرحبا بالعالم — a greeting in Arabic next to **welcome in** and \`OPEN\`.
> > Inside the shop, two small notes are pinned side by side:
> > - Order tea leaves before nine
> >   - Black tea, jasmine, and ~~coffee beans~~ cardamom (see [receipt](https://example.com))`,

  `## Scraps from an old notebook

A folded sheet inside the cover wraps an example inside four backticks:

\`\`\`\`md
The inner sample reads:
\`\`\`ts
const ready = true;
\`\`\`
\`\`\`\`

On the next page, a single compact line copied straight from a log export:

\`\`\`
{"id":"01JXYZ","payload":[1,2,3,4,5,6,7,8,9,10],"data":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}
\`\`\`

And in the margin, raw spacing and a tiny patch:

\`\`\`
plain text with  leading   spaces
    and indentation
\`\`\`

\`\`\`diff
- const draft = localStorage.getItem("draft");
+ const draft = await userData.readDraft();
\`\`\``,

  `## Two kinds of numbers on a receipt

Having $5 and $10 notes in a coat pocket is pocket change; $x_1 + x_2 = 10$ in an algebra book is a puzzle.

The margin of the notebook carries an escaped \\$100 and a familiar sum $\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}$:

$$
\\begin{bmatrix} 1 & 2 & 3 \\\\ 4 & 5 & 6 \\\\ 7 & 8 & 9 \\end{bmatrix}
\\begin{pmatrix} x \\\\ y \\\\ z \\end{pmatrix}
=
\\begin{pmatrix} x + 2y + 3z \\\\ 4x + 5y + 6z \\\\ 7x + 8y + 9z \\end{pmatrix}
$$`,

  `## Addresses copied from a bookmark

The bookmark folder kept [assistant-ui][aui] and a printed https://example.com on the back of a postcard.

[aui]: https://www.assistant-ui.com

Two photographs slipped out of the album — one still bright, the other negative long since lost:

![Spring color swatch](https://placehold.co/320x120/png)

![Missing negative](https://invalid.example/does-not-exist.png)

At the bottom of the envelope someone had drawn a <u>pencil underline</u>, light enough to miss at first glance.`,
];

const REASONING_TEXT =
  "The rain has just stopped and I'm wondering whether the noodle shop is still open. The owner mentioned moving across the river last month — is the new stove already fired up?";

const REASONING_REPLY = `## After the rain

Two streets over, the smell of broth and scallions gave it away. The new room is wider, and the owner still waves regulars inside through the steam.`;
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
  return `## Light and color along the way

A small gallery gathered from a few places: remote photographs, vector cards and flat color swatches.

### From far away

![Seeded photo ${Math.random().toString(36).slice(2, 6)}](${remote[0]})

![HTTPS placeholder](${remote[1]})

### Vector cards

![Vector badge](${svgCardUri(pick(["Vector SVG", "Color badge", "Inline Card"]), "#111827", "#f9fafb")})

### Color swatches

![Coral PNG](data:image/png;base64,${SAMPLE_PNGS[0]})

![Blue PNG](data:image/png;base64,${SAMPLE_PNGS[1]})`;
};

const SLOW_REPLY = `## Time enough for a pot of tea

When the first tiny bubbles rise in the kettle, the kitchen fills with the **soft murmur of water**. Break a corner of aged leaves into the warmed cup, rinse them briefly with hot water, and pour a slow stream along the rim.

- The first infusion wakes the leaves; ten seconds is plenty
- By the second pour the liquor turns from pale amber to deep garnet
- A plain stoneware mug works just as well as fine porcelain

> Good tea rewards patience more than expensive vessels. Sit down and finish the cup while it is still warm.

On a scrap of paper beside the tray: $e^{i\\pi} + 1 = 0$, a circle that always closes neatly.

\`\`\`ts
export const steepSeconds = { first: 12, second: 20, third: 30 };
\`\`\`

Outside, the rain has stopped. Setting the empty cup upside down on the bamboo mat, the last warmth rises slowly, like a sentence no one is in a hurry to finish.`;

const FAST_REPLY = `## Morning bulletin

- Line 3 trains running every 3 minutes during the commute
- Spring blossoms arriving a week early at the south market
- Brief showers expected after lunch; pack a light umbrella

${REPLIES[1]}`;

const MARKDOWN_MEGA = `# Field Almanac · Miscellany

## Part I · On the Road

### Notes in the Margin

Scribbled over tea at the ferry landing: **heavy ink**, *lighter marginalia*, ***both at once***, and a crossed-out ~~old date~~ beside \`kettle-07\`. A worn [field guide](https://www.assistant-ui.com "title") sits nearby, with https://example.com on its back cover.

#### Itinerary

##### North Bank Halt

###### Ferry Tea Shed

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

| Place | Milepost | Fare |
| :--- | :---: | ---: |
| Stonebridge | \`a\\|b\` junction | 123 |
| A narrow cell wrapping neatly across two lines | [link](https://example.com) | 4.5 |

Inline $a^2+b^2=c^2$ sits in a sentence, while the display integral gets a line of its own:

$$
\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}
$$

\`\`\`python
def fib(n: int) -> int:
    return n if n < 2 else fib(n - 1) + fib(n - 2)
\`\`\`

\`\`\`mermaid
flowchart LR
  A[Landing] --> B{High water?}
  B -- yes --> C[Take ridge path]
  B -- no --> D[Cross by ferry]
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
plt.title("Damped harmonic signal")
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
  return `## Results\n\nThe tasks just finished came back with results; here is the useful part:\n\n${sections.join("\n\n")}${imageBlocks.length ? `\n\n### Generated images\n\n${imageBlocks.join("\n\n")}` : ""}`;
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

What the browser/webview context running the demo model can observe (the model itself only sees the dump above, not this machine state — Read directly from this window's browser context):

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
  "late-night diner neon",
  "micro-ecosystems in tidal pools",
  "how a TypeScript compiler checks types",
  "Martian dust storms and solar panels",
  "the foam science of whipped tea",
  "mycelium networks beneath city sidewalks",
  "why cats prefer cardboard boxes",
  "ownership and borrowing in Rust",
  "Monte Carlo estimation",
  "the smell of rain on hot asphalt",
  "clock drift in distributed systems",
  "tactile switches in mechanical keyboards",
];

const SUBJECTS = [
  "probe",
  "sample",
  "node",
  "batch",
  "signal",
  "colony",
  "compiler",
];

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
  "Keep the tone loose, like a late-night radio host with a dry sense of humor.",
  "Write it like a museum placard: restrained, precise and quietly scholarly.",
  "Describe it as a small mystery unfolding in an ordinary kitchen.",
  "Frame it as a crisp field report with numbers and a clear takeaway.",
  "Give it the opening cadence of a quiet science-fiction story.",
  "Let it read like a notebook entry made on a long train journey.",
];

/** Native-script passages across major, minority and historical languages. */
type LocaleSample = {
  name: string;
  title: string;
  text: string;
  list: [string, string, string];
  rtl?: boolean;
};

const LOCALES: LocaleSample[] = [
  {
    name: "中文",
    title: "雨后的老街",
    text: "雨停以后，老街上的梧桐叶被风一吹，路面上便亮起一片片碎金似的光。",
    list: [
      "清晨去巷口吃一碗热面",
      "沿着河岸慢慢走回家",
      "在窗边读完那本旧小说",
    ],
  },
  {
    name: "漢文",
    title: "蘭亭雅集",
    text: "天朗氣清，惠風和暢。仰觀宇宙之大，俯察品類之盛，所以遊目騁懷，足以極視聽之娛，信可樂也。",
    list: ["惠風和暢，天朗氣清", "曲水流觴，列坐其次", "羣賢畢至，少長咸集"],
  },
  {
    name: "粵語",
    title: "收工之後嘅街市",
    text: "而家啱啱停雨，街市嗰邊嘅燈光映喺濕漉漉嘅石板上，成條街都暖笠笠咁。",
    list: [
      "朝早去茶樓飲杯普洱、食件燒賣",
      "夜晚收工搭電車慢慢返屋企",
      "同街坊喺樓下傾兩句家常",
    ],
  },
  {
    name: "Bahasa Melayu",
    title: "Selepas hujan",
    text: "Selepas hujan turun, jalan di kampung menjadi licin dan udara dipenuhi bau tanah yang basah.",
    list: [
      "Pergi ke pasar pagi membeli buah",
      "Bersiar-siar di tepi pantai petang hari",
      "Minum teh tarik bersama rakan lama",
    ],
  },
  {
    name: "日本語",
    title: "夜明けの港",
    text: "夜明け前の港は静かで、水面に灯台の光がゆらゆらと揺れている。",
    list: [
      "朝の市場で魚を選ぶ",
      "古い地図を広げて街を歩く",
      "雨上がりのにおいを確かめる",
    ],
  },
  {
    name: "한국어",
    title: "안개가 걷히는 아침",
    text: "새벽 안개가 걷히면 산 능선이 한 겹씩 드러나고, 마을에는 불이 켜진다.",
    list: [
      "따뜻한 국물 끓이기",
      "오래된 서점 구경하기",
      "달빛 아래 천천히 걷기",
    ],
  },
  {
    name: "Français",
    title: "La pluie du matin",
    text: "Sous la pluie fine, les pavés de la vieille ville brillent comme des écailles.",
    list: [
      "Cueillir des châtaignes",
      "Lire une carte annotée",
      "Écouter la radio lointaine",
    ],
  },
  {
    name: "Español",
    title: "Viento del sur",
    text: "El viento del sur trae olor a azahar y voces de los patios abiertos.",
    list: [
      "Trazar una ruta costera",
      "Preparar café de olla",
      "Mirar las nubes cambiar",
    ],
  },
  {
    name: "Português",
    title: "Maré baixa",
    text: "A maré baixa descobre rochas cobertas de algas e pequenas poças de água clara.",
    list: [
      "Ouvir o rádio antigo",
      "Anotar os pássaros vistos",
      "Caminhar até o farol",
    ],
  },
  {
    name: "Deutsch",
    title: "Morgennebel im Wald",
    text: "Im Morgennebel erscheint der Wald schrittweise, als würde jemand ein Bild aufrollen.",
    list: [
      "Brot im Ofen backen",
      "Eine alte Karte falten",
      "Den Regen beobachten",
    ],
  },
  {
    name: "Русский",
    title: "Утро после снега",
    text: "За ночь снег припорошил тропинку, и первые следы оленей ведут к реке.",
    list: [
      "Растопить печь до рассвета",
      "Записать наблюдения в тетрадь",
      "Сварить горячий чай с травами",
    ],
  },
  {
    name: "Ελληνικά",
    title: "Στο λιμάνι",
    text: "Στο λιμάνι του νησιού, τα καΐκια ταλαντεύονται απαλά στο φως του απογεύματος.",
    list: ["Ψάρεμα στην αυγή", "Περπάτημα στα στενά", "Παρατήρηση αστεριών"],
  },
  {
    name: "Tiếng Việt",
    title: "Sớm mai bên biển",
    text: "Sương sớm phủ trên bãi biển, tiếng mái chèo chạm vào mặt nước nghe rất khẽ.",
    list: [
      "Pha một ấm trà sen",
      "Đi qua chợ quê lúc sáng",
      "Nghe gió qua hàng tre",
    ],
  },
  {
    name: "ไทย",
    title: "ยามเช้าตลาดลอย",
    text: "ยามเช้าตลาดลอยเต็มไปด้วยเรือไม้ กลิ่นกาแฟและดอกไม้ลอยมาตามสายน้ำ",
    list: ["ตักบาตรยามเช้า", "เดินชมตลาดริมคลอง", "นั่งเรือดูพระอาทิตย์ตก"],
  },
  {
    name: "हिन्दी",
    title: "सुबह की धूप",
    text: "सुबह की धूप में नदी का पानी चाँदी की तरह चमकता है और नाविक अपनी डोरियाँ सँभालते हैं।",
    list: ["बाज़ार से फूल खरीदना", "मिट्टी के दीपक जलाना", "पुराने किले की दीवारें देखना"],
  },
  {
    name: "বাংলা",
    title: "বর্ষার পরের বিকেল",
    text: "বর্ষার পরে পুকুরের ধারে সবুজ ঘাস জনে, বিকেলের আলোয় জল ফোঁটায় ঝিলিমিলি করে।",
    list: [
      "ভোরে নদীর ঘাটে যাওয়া",
      "পুরোনো বইয়ের দোকান খুঁজে বের করা",
      "বৃষ্টির দিনে চা খাওয়া",
    ],
  },
  {
    name: "தமிழ்",
    title: "மழை நின்ற பிறகு",
    text: "மழை நின்றதும் சாலையோர மரங்களின் இலைகளில் துளிகள் மின்னிக் கொண்டிருக்கின்றன.",
    list: [
      "காலையில் கோயில் கோபுரம் பார்த்தல்",
      "பழைய புத்தகங்கள் வாங்குதல்",
      "சூறாவளிக்குப் பிறகு வானம் பார்த்தல்",
    ],
  },
  {
    name: "తెలుగు",
    title: "ఉదయం వెలుగు",
    text: "ఉదయం వెలుగులో పొలాలు పచ్చని నాణేర్లవలె మెరిసిపోతాయి, చీమలు వరుసలో నడుస్తాయి.",
    list: ["మూగబోయిన పుస్తకాలు చదవడం", "చెట్ల నీడలో విశ్రమించడం", "పల్లెటూరు వీధులు చూడడం"],
  },
  {
    name: "മലയാളം",
    title: "മഴയ്ക്ക് ശേഷം",
    text: "മഴയത്ത് പാലത്തിന്റെ നിഴൽ വെള്ളത്തിൽ പതിയുന്നു. കാട്ടിൽ കാട്ടുവല്ലിയുടെ മണം പരത്തുന്നു.",
    list: ["പുഴയുടെ തീരത്ത് നടക്കുക", "പഴമയുള്ള കടകൾ കാണുക", "മഴക്കാലത്ത് ചായ കുടിക്കുക"],
  },
  {
    name: "Kiswahili",
    title: "Baada ya mvua",
    text: "Baada ya mvua kubwa, njia za kijiji zinakuwa safi na harufu ya udongo unaganda.",
    list: [
      "Kupanda mti wa matunda",
      "Kusoma barua za zamani",
      "Kutazama ng'ombe baharini",
    ],
  },
  {
    name: "Yorùbá",
    title: "Ọwọ́ ọwọ́ a máa ṣeun",
    text: "Agbajo ọwọ́ la fi ń sọ̀ṣọ̀, àjọjọ ọwọ́ la fi ń sọ ayọ̀.",
    list: [
      "Kílọ Ọlọ́run ní ìrètí",
      "Kí ẹ̀gbọ́n ẹ̀wùn kẹ́yìn",
      "Ṣe ìwádìí ohun tuntun",
    ],
  },
  {
    name: "Cymraeg",
    title: "Niwl ar y mynydd",
    text: "Mae'r niwl yn codi o'r cwm ar fore oer, a daw lleisiau'r defaid i glustiau'r dre.",
    list: [
      "Cerdded ar hyd y bryn",
      "Baker mesur o fara bara",
      "Darllen hanes y pentref",
    ],
  },
  {
    name: "Gàidhlig",
    title: "Uisge air na beinntean",
    text: "Tha an t-uisge a' tuiteam gu bog air na beinntean, agus tha na craobhan a' glasadh.",
    list: [
      "Dèan tì deas le lus",
      "Coimhead air a' choille",
      "Rach air chall san sgùrr",
    ],
  },
  {
    name: "Íslenska",
    title: "Eldur og ís",
    text: "Ísland er land elds og íss, þar sem jöklar og fjöll mætast undir loftinu.",
    list: [
      "Hitta gamla vin á kaffihúsi",
      "Lesast skýljaljós á lofti",
      "Fara með bók um nóttina",
    ],
  },
  {
    name: "Davvisámegiella",
    title: "Buorre beaivi",
    text: "Buorre beaivi! Mii leat Sámis, ja mii ovdánahttit min giella ja kultuvrra.",
    list: [
      "Viežžat bohccot vuođđun",
      "Čállit dievi doibmi",
      "Gulan buohccáiváldima",
    ],
  },
  {
    name: "Euskara",
    title: "Itsasaldean",
    text: "Itsas labarrean olatuak harri beltzen aurka jotzen dira, eta itsasbeak urrutira duħutzen du.",
    list: [
      "Goizu argiztapena ikusi",
      "Herriko liburu-dendan sartu",
      "Mendi bidean mendi-hastoak topatu",
    ],
  },
  {
    name: "አማርኛ",
    title: "የዝናብ ወቅት",
    text: "በሌሊቱ ዝናብ ከተማው ተጠርቶታል፤ በነጋው ጠዋት ቡና ወደ ቤቶች ይቀመሣል።",
    list: ["በገበታ ላይ ለመቀመጥ", "የቆንጆ መንገድ ጉዳይ መናገር", "ለወንድሞች መልክት መላክ"],
  },
  {
    name: "ქართული",
    title: "მთების ღამე",
    text: "მთებში ღამის სიცივე ჯერ კიდევ იგრძნობა, ხოლო ვაზის ყურძენი უკვე მოუმწიფარია.",
    list: [
      "ახალი ღვინის დაგემოვნება",
      "ძველი ეკლესიის ნახვა",
      "მთის ფერხულზე გასვლა",
    ],
  },
  {
    name: "Հայերեն",
    title: "Արևամուտք",
    text: "Արևամուտքին Արարատը մշուշի մեջ է կորչում, և քաղաքի ձայները խորանում են։",
    list: [
      "Կաթսա լավ հաց պատրաստել",
      "Հին ձեռագրերը բծախնդրել",
      "Լեռան ոտքով քայլել",
    ],
  },
  {
    name: "සිංහල",
    title: "උදෑසන සිසිල",
    text: "මම උදෑසනට පොකුණ වෙත යනවා. ගමේ පාරේ පිරිමි සෙල්ලම් කරනවා.",
    list: ["පොකුණ වෙත යාම", "පොකුණේ මල් නෙළීම", "කුඹුරෙන් නිවෙස්ට පැමිණීම"],
  },
  {
    name: "မြန်မာဘာသာ",
    title: "နံနက်ခင်း",
    text: "နံနက်ခင်းတွင် မြစ်ကြီးပေါ်ကို နေရောင်ကျလာသည်။ ကျေးရွာသားများ လယ်ယာသို့ သွားကြသည်။",
    list: ["မြန်မာသီချင်းနားထောင်ခြင်း", "ရေတွင်းဘေးတွင် သစ်ပင်စိုက်ခြင်း", "နံနက်စစ်ခရီးထွက်ခြင်း"],
  },
  {
    name: "ភាសាខ្មែរ",
    title: "ព្រឹកព្រលឹម",
    text: "នៅព្រឹកព្រលឹម ការដើរតាមផ្លូវភូមិតែងតែមានអារម្មណ៍ថ្មីជានិច្ច។",
    list: ["ដើរមើលប្រាសាទចាស់", "ញាំបាយជាមួយគ្រួសារ", "ស្តាប់សំឡេងចម្រៀងផ្ទះបាយ"],
  },
  {
    name: "ພາສາລາວ",
    title: "ຕອນຕົ້ນມື້",
    text: "ທຸກຄົນມາຮວມກັນຢູ່ບ້ານພວກເຮົາ ພ້ອມທັງຮຽນວັດທະນະທຳທ້ອງຖິ່ນ.",
    list: ["ຕື່ນຂຶ້ນມາເຮັດວຽກກ່ອນເຊົ້າ", "ຍ່າງຕາມທາງບ້ານຊົມວິວພູຜາ", "ນັ່ງຮັບຟັງສຽງຂັນທີ່ພາກພື້ນ"],
  },
  {
    name: "ᐃᓄᒃᑎᑐᑦ",
    title: "ᓄᓇᖓᑦ",
    text: "ᓄᓇᖓᑦ ᖁᕐᓂᖅᑐᖅ, ᓴᓂᐊᒧᑦ ᑕᑯᓂᖅᐸᓪᓗᐊᑎᒍᑦ.",
    list: ["ᖃᕐᓂᖅ ᐊᕙᑎᓂᒃ ᓇᐃᓈᕐᓂᖅ", "ᐅᔾᔨᕐᓂᖅ ᖁᐊᕐᓂᖅ", "ᐊᓂᐊᑎᒍᑦ ᑎᑭᙵᓂᖅ"],
  },
  {
    name: "ᏣᎳᎩ",
    title: "ᎤᎾᏓᏩᏛ",
    text: "ᏙᎯᏄᎪ ᎤᏪᏍᏕ ᎦᏙᎯ ᎡᎶᎯ, ᏍᎩᏓ ᎤᏓᏢ ᎠᎴ ᎠᎹ ᎤᎾᏓᏩᏛ.",
    list: ["ᎠᎵᏍᎩᏍᏗ ᎦᏃᏥᎢᏍᏕᎢ", "ᏚᎬᏚᏛᎢ ᎠᏓᎵᏙᏢᎢ", "ᎤᎦᏔᎦᏘᏗ ᎡᎲᎢ"],
  },
  {
    name: "ꆈꌠ꒿",
    title: "ꋍꑍꋒ",
    text: "ꆈꌠꅇꂷ ꊨꏦꃅꄹꎆ, ꑿꆈꌠꁍꁠꎔꇁꃨꀕ.",
    list: ["ꋍꑍꋒꃅꀕꇁꂘꅍ", "ꄔꆹꊖꆱꑍꋌꅐꇁ", "ꂘꆈꌠꅇꂷꌌꂘꊐ"],
  },
  {
    name: "Монгол хэл",
    title: "Нутаг",
    text: "Монгол улс нутаг дэвсгэрээрээ уудам тал, хөх тэнгэртэй эх орон юм.",
    list: [
      "Сүү чанахад зөгий амсаад үлдээх",
      "Хаднаас гарсан хайрсан хаврын үдэшийг тэмдэглэх",
      "Нүүдэлчдийн дуунаар дараах дуунуудыг сонсох",
    ],
  },
  {
    name: "Монгол бичиг",
    title: "ᠰᠠᠷ᠎ᠠ",
    text: "ᠮᠣᠩᠭᠣᠯ ᠬᠡᠯᠡ ᠮᠥᠩᠭᠣᠯ ᠦᠨᠳᠦᠰᠦᠲᠡᠨ ᠦ ᠰᠤᠷᠪᠤᠯᠵᠢ ᠮᠥᠷᠲᠡᠭᠡ ᠪᠣᠯᠤᠨ᠎ᠠ᠃",
    list: ["ᠲᠡᠯᠡᠭᠡ ᠶᠢᠨ ᠰᠠᠭᠤᠯᠭ᠎ᠠ", "ᠨᠤᠲᠤᠭ ᠤᠨ ᠲᠠᠯ᠎ᠠ", "ᠮᠥᠷᠢᠨ ᠤᠵᠠᠢ"],
  },
  {
    name: "العربية",
    title: "بعد العاصفة",
    text: "بعد انقشاع الغبار، ظهرت القافلة على حافة الصحراء وقد خفّ صوت الأجراس.",
    list: [
      "شرب قهوة الهيل عند الفجر",
      "تتبّع النجوم في مخيّم الواحة",
      "ترتيب أوراق المخطوطات القديمة",
    ],
    rtl: true,
  },
  {
    name: "فارسی",
    title: "باد کوهستان",
    text: "بادِ کوهستانی بو‌ی یاس را از باغ‌های دِرَه به کوچه‌های تنگ می‌رساند.",
    list: [
      "چای با بهارنارنج نوشیدن",
      "گفت‌وگو با کشاورزان روستا",
      "خواندن حافظ در شب مهتابی",
    ],
    rtl: true,
  },
  {
    name: "اردو",
    title: "بارش کے بعد",
    text: "بارش کے بعد پرانے لاہور کی گلیاں گلاب اور مٹی کی خوشبو سے مہک اُٹھتی ہیں۔",
    list: [
      "فجر کی سبزی منڈی جانا",
      "دریا کے کنارے چائے پینا",
      "پرانی کتابوں کی حویلی دیکھنا",
    ],
    rtl: true,
  },
  {
    name: "עברית",
    title: "אור הערב",
    text: "אור הערב נופל על אבני הכותל והעיר מתמלאת קולות של צעדים ושירה.",
    list: [
      "לשתות תה עם נענע בשוק",
      "לקרוא פואמה של ביאליק",
      "לצאת לטיול בערבה בשחר",
    ],
    rtl: true,
  },
  {
    name: "ئۇيغۇرچە",
    title: "كېچىلىك سالماق",
    text: "تاغ ئېتەكلىرىدە كېچىلىك سالماق ئەڭ سېلىقلىق كەيپىياتقا تولدى.",
    list: [
      "چايخانىدا نان بىلەن چاي ئىچىش",
      "بازاردا قېزىل كېمەلەرنى كۆرۈش",
      "يول بويى قۇرۇلما توغرىلىرىنى ئاڭلاش",
    ],
    rtl: true,
  },
  {
    name: "پښتو",
    title: "د غرونو باد",
    text: "د غرونو له بادونو وروسته، د كلي غلیانې ته د سندرو غږ رسېږي.",
    list: [
      "د چاي دکان ته زيارت",
      "په دېوېارونو باندې د لمر سايې",
      "د زړو کيسه گوتونکو شنيدنه",
    ],
    rtl: true,
  },
  {
    name: "ދިވެހި",
    title: "ފަލަސްތަމި",
    text: "މި ރާއްޖެގެ ފަލަސްތަމީއަށް ފައްޓަވާ ގިފުތުގެން ކުރިއަށް ދާނެ އެވެ.",
    list: ["މިސްކިތަށް ދިއުން", "ކަނޑު ބުނިކޮތައް އެނގުން", "ރަނގަޅު ވަރަކަށް ހިފެހެއްޓުން"],
    rtl: true,
  },
];

/** Extra non-Latin historical / rare scripts without needing full prose. */
const RARE_SCRIPTS: [string, string][] = [
  ["Runic · Elder Futhark", "ᚠᚢᚦᚨᚱᚲ ᚷᚹᚺᚾᛁᛃ ᛇᛈᛉᛊ ᛏᛒᛖᛗᛚᛜ ᛞᛟ"],
  ["Ogham", "ᚁᚂᚃᚄᚅ · ᚆᚇᚈᚉᚊ · ᚋᚌᚍᚎᚏ"],
  ["Gothic", "𐌲𐌰𐍂𐌳𐌹𐌰 𐌰𐌽𐌰 𐍃𐍅𐌰𐌻𐌱𐌹𐌰"],
  ["Cuneiform", "𒀭𒂗𒆠 𒇻𒀀𒉈 𒊺𒊑𒁹"],
  ["Deseret", "𐐔𐐇𐐝𐐀𐐁𐐇𐐓 𐐚𐐀𐑌𐐘𐐓 𐐓𐐇𐐌𐐞"],
  ["Syriac Estrangela", "ܣܘܪܝܝܐ ܫܠܡ ܥܠܝܟܘܢ"],
  ["Balinese", "ᬕᬦ᭄ᬤᬶᬓᬦᬃ · ᬩᬮᬶ"],
  ["Sundanese", "ᮞᮥᮔ᮪ᮓᮔ᮪ᮞᮥᮔ᮪ᮓᮒᮔ᮪"],
  ["Tagalog (Baybayin)", "ᜊᜌ᜔ᜊᜌᜒᜈ᜔ · ᜏᜒᜎᜅ᜔ ᜉᜒᜎᜒᜉᜒᜈᜓ"],
  ["Buginese Lontara", "ᨔᨒᨗᨄᨚᨔᨛᨙ · ᨀᨘᨄᨛᨔᨚᨒ"],
  ["New Tai Lue", "ᦠᦱᧀᦂᦰ · ᦈᧁᦓᧁᦟᧄ"],
  ["Canadian Syllabics", "ᑌᑊ̯ᐁ ᓂᗞᑊᓀᗞ ᐅᑎᕀ"],
];

const RTL_SNIPPETS: string[] = [
  "السعر النهائي هو 250$ بعد خصم 15% — للاستعلام اتصل بالرقم +20 10 1234 5678.",
  "בקובץ `config.ts` השתנה הערך מ-42 ל-100, והסדר החדש הוא: ג׳, ב׳, א׳!",
  "تاریخ ارسال: ۱۴۰۴/۰۵/۱۲ — مسیر `/Users/admin/Desktop/فایل.pdf` آماده است.",
  'إذا كتبت "(hello)" بالداخل فإن الأقواس (1 + 2) تنعكس بصريًا أحيانًا!',
  "چای «سبز» و نان «سنگک» — جمع کل: 3,450 تومان (بدون مالیات 9%).",
];

const SYMBOL_BANKS: string[][] = [
  [
    "∀",
    "∃",
    "∈",
    "∉",
    "⊂",
    "⊆",
    "∪",
    "∩",
    "∧",
    "∨",
    "¬",
    "⊕",
    "⊗",
    "⊥",
    "⊤",
    "⊢",
    "⊨",
  ],
  ["⇄", "⇝", "⟶", "⟹", "↺", "↻", "↦", "↬", "↫", "⤴", "⤵", "⇋", "⇌", "⟿"],
  [
    "▲",
    "△",
    "▽",
    "▼",
    "◀",
    "▶",
    "◆",
    "◇",
    "◈",
    "⬡",
    "⬢",
    "⬣",
    "⬢",
    "◬",
    "⧊",
    "⧉",
  ],
  [
    "¤",
    "€",
    "£",
    "¥",
    "₹",
    "₿",
    "₩",
    "₽",
    "¢",
    "№",
    "™",
    "©",
    "®",
    "℠",
    "Ω",
    "Å",
    "μ",
  ],
  [
    "✦",
    "✧",
    "✪",
    "✯",
    "✺",
    "❂",
    "❖",
    "❦",
    "❧",
    "☙",
    "⚘",
    "⚙",
    "⚖",
    "⚗",
    "☯",
    "☮",
    "☸",
  ],
  [
    "♠",
    "♣",
    "♥",
    "♦",
    "♛",
    "♜",
    "♞",
    "⚄",
    "⚅",
    "⚂",
    "☿",
    "♀",
    "♃",
    "♄",
    "☌",
    "☍",
    "⚹",
  ],
  ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏", "⠟", "⠿", "⣿", "⡿", "⢿"],
  ["𝄞", "𝄢", "𝄽", "𝄾", "𝄿", "♩", "♪", "♫", "♬", "𝅘𝅥", "𝅗𝅥"],
  [
    "°",
    "±",
    "×",
    "÷",
    "√",
    "∛",
    "∜",
    "∞",
    "≈",
    "≠",
    "≤",
    "≥",
    "≡",
    "≢",
    "∼",
    "≅",
    "∝",
  ],
];

const randomSymbols = (count: number): string =>
  Array.from({ length: count }, () => pick(pick(SYMBOL_BANKS))).join(" ");

const rtlLine = (sample: LocaleSample): string =>
  sample.rtl ? `\u200f${sample.text}` : sample.text;

const polyglotSection = (): string => {
  const pool = [...LOCALES];
  const lines: string[] = [];
  for (let i = 0; i < 4 && pool.length > 0; i++) {
    const [sample] = pool.splice(Math.floor(Math.random() * pool.length), 1);
    lines.push(`> ${rtlLine(sample!)}`);
  }
  return `### 🌐 Voices from elsewhere\n\n${lines.join("\n>\n")}`;
};

const rtlStressSection = (): string => {
  const pool = LOCALES.filter((l) => l.rtl);
  const first = pick(pool);
  const second = pick(pool.filter((l) => l.name !== first.name));
  return `### ${"\u200f"}${first.title}\n\n${rtlLine(first)}\n\n- ${pick(RTL_SNIPPETS)}\n- ${pick(RTL_SNIPPETS)}\n- ${"\u200f"}**${second.list[0]}** · ${second.list[1]} · ${second.list[2]}\n\n| زبان | مقدار | کد |\n| --- | ---: | --- |\n| فارسی | ۱۲۳ | \`x = 1\` |\n| العربية | ٤٥٦ | \`y = 2\` |`;
};

const rareScriptsSection = (): string => {
  const pool = [...RARE_SCRIPTS];
  const items = Array.from({ length: 5 }, () => {
    const idx = Math.floor(Math.random() * pool.length);
    return pool.splice(idx, 1)[0]!;
  });
  return `### Scripts at the far edges of Unicode\n\n${items.map(([label, sample]) => `- **${label}**：${sample}`).join("\n")}\n\n> Combining marks and enclosures:\`a\u0301\` ${pick(["a\u0301", "x\u20e3", "q\u0308", "n\u0303"])} · Tag-flag sequence 🏴󠁧󠁢󠁥󠁮󠁧󠁿 · Braille patterns:${randomSymbols(10)}`;
};

const symbolStressSection = (): string =>
  `### ✦ Glyph atlas\n\n${randomSymbols(18)}\n\n\`\`\`text\n╔══════════════╦══════════╗\n║  ↺ ⟹ ◈ ⬡ ⚙  ║ ${randomSymbols(3).padEnd(9)} ║\n╠══════════════╬══════════╣\n║  ${randomSymbols(6)}   ║ ∞ ≠ ∇ ≈  ║\n╚══════════════╩══════════╝\n\`\`\`\n\nMath, currency and alchemical glyphs: $\\forall \\varepsilon > 0,\\ \\exists \\delta$ · ${randomSymbols(12)}`;

const polyglotArticle = (exclude?: string): string => {
  const choices = exclude ? LOCALES.filter((l) => l.name !== exclude) : LOCALES;
  const sample = pick(choices);
  const rlm = sample.rtl ? "\u200f" : "";
  const items = sample.list
    .map((item, i) => `${i + 1}. ${rlm}${item}`)
    .join("\n");
  const boldItem = sample.list[1];
  const line = sample.rtl ? `${rlm}**${boldItem}**` : `**${boldItem}**`;
  return `## ${rlm}${sample.title}\n\n${rtlLine(sample)}\n\n${line}\n\n${items}\n\n> ${rlm}${sample.text}`;
};

const SECTION_GENERATORS: ((topic: string) => string)[] = [
  (topic) =>
    `### ${topic}\n\n${pick(TONES)} A closer look at ${topic}.` +
    `\n\n- Observation A: ref **#${int(10, 99)}**, confidence ${int(60, 99)}%\n- Observation B: \`${pick(["snapshot", "cache_hit", "retry_once"])}\` reported healthy\n- Note: ~~the old assumption~~ the newer reading fits better`,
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
    return `### Sample matrix\n\n| # | ${cols.join(" | ")} |\n| --- | ${cols.map(() => "---:").join(" | ")} |\n${rows.join("\n")}`;
  },
  () => pick(CODE_SNIPPETS)(),
  () =>
    `### A note on formulas\n\nOne compact way to write it is $\\alpha = ${FORMULAS[0]}$; expanded out:\n\n$$\n${pick(FORMULAS)}\n$$\n\n> Keep the units consistent; it converges as $n \\to \\infty$.`,
  () => {
    const a = pick(["Sender", "CLI", "Client", "Worker"]);
    const b = pick(["Scheduler", "Runtime", "Storage", "Engine"]);
    return `### Message sequence\n\n\`\`\`mermaid\nsequenceDiagram\n  participant A as ${a}\n  participant B as ${b}\n  A->>B: dispatch(job-${int(100, 999)})\n  B-->>A: ack (${int(1, 90)}ms)\n  A->>B: stream/chunk\n  B-->>A: done\n\`\`\``;
  },
  () =>
    `### Troubleshooting checklist\n\n1. Narrow it down to a minimal input (around ${int(10, 500)} rows)\n2. Confirm \`trace_id\` appears end to end in the logs\n   - If missing, turn on verbose logging\n   - If present, align the timestamps\n3. Match the symptom below:\n\n| Symptom | Likely cause | Next step |\n| --- | --- | --- |\n| Stalls midway | Consumer lag | Restart worker |\n| Intermittent 502 | Flaky upstream | Retry with backoff |`,
  () =>
    `### Letterforms\n\nSide by side: ${pick(TOPICS)} in **${pick(["fuchsia", "cobalt", "vermilion", "ochre"])}**.\n\n> Combining marks: éêẽ · Emoji: ${pick(["🦀", "🛰️", "🍜", "🪐", "🫧"])} · Long word: pneumonoultramicroscopicsilicovolcanoconiosis`,
  (topic) =>
    `### A marginal quote\n\n> "The best part of ${topic} is rarely the answer itself — it is the moment you realize you were asking the wrong question."\n>\n> — from a fictional interview (${int(1960, 2026)})\n\nRead for the **conclusion** first, then trace the method backward.`,
  () =>
    `### Flow sketch\n\n\`\`\`mermaid\nflowchart ${pick(["LR", "TD"])}\n  A[Collect] --> B{Filter}\n  B -->|keep ${int(50, 95)}%| C[Aggregate]\n  B -->|drop| D[Archive]\n  C --> E[Publish]\n\`\`\``,
  () => polyglotSection(),
  () => rtlStressSection(),
  () => rareScriptsSection(),
  () => symbolStressSection(),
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
    `## Mixed gallery (${count} pieces · https / svg / png)\n\n` +
    Array.from(
      { length: count },
      (_, i) => `![Gallery piece ${i + 1}](${sources[i % sources.length]})`,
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
    ? `## ${pick(["Field notes", "Small observations", "Quick breakdown", "Loose thoughts"])} · ${topic}`
    : `## ${pick(TOPICS)}`;
  const tail = chance(0.35)
    ? `\n\n---\n\n**TL;DR** — ${pick(["Details outlast hunches.", "Make it run, then make it elegant.", "The edges are where things get interesting."])}`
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
  if (includesAny(["polyglot", "multilingual", "多语言", "多语", "语种"])) {
    const first = polyglotArticle();
    const firstTitle = first.split("\n", 1)[0]!;
    const second = polyglotArticle(firstTitle);
    return text(`${first}\n\n---\n\n${second}\n\n${symbolStressSection()}`);
  }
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
    ...Array.from({ length: 4 }, () => () => textPlan(polyglotArticle())),
    ...Array.from({ length: 2 }, () => () => textPlan(polyglotSection())),
    ...Array.from({ length: 2 }, () => () => textPlan(rtlStressSection())),
    () => textPlan(rareScriptsSection()),
    () => textPlan(symbolStressSection()),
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
