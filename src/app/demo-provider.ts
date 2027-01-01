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
  `## 山脊笔记

清晨走到垭口时，雾气把**远处的林线**擦成了*淡墨色*。鞋底的旧泥 ~~还没干透~~，口袋里揣着一小段写满 \`ridge-07\` 的纸条。

### 沿途

- 背风坡的苔藓比向阳坡厚一倍
- 溪水的声音在转弯处忽然变大
  - 桥下有一截被冲白的杉木

1. 在茶摊补满水壶
2. 沿旧栈道向北
3. 日落前下到村子

> 山路不会记住任何人的名字，但草叶记得昨夜停过谁的雨。

---

下午的太阳把云影推得很低，像翻过一页[地理杂志](https://www.assistant-ui.com)。`,

  `## 三种咖啡豆的杯测记录

| 产地 | 烘焙度 | 风味笔记 |
| --- | :---: | --- |
| 耶加雪菲 | 浅烘 ✅ | 茉莉花香、柑橘尾韵 |
| 哥伦比亚瑰夏 | 浅中烘 ✅ | 水蜜桃、佛手柑 |
| 曼特宁 | 深烘 | 黑巧克力、雪松 |

> 水温降到 92°C 左右时，酸质会变得柔和许多。`,

  `## 写一个简单的时间分片器

把一批零碎的待办轮流排进时间片，思路很像传接球：

\`\`\`ts
type Stream = AsyncGenerator<string>;

async function* roundRobin(source: Stream): Stream {
  for await (const chunk of source) {
    yield chunk.trim();
  }
}
\`\`\`

平时直接调用 \`roundRobin(source)\` 就能拿到一个接一个的片段。`,

  `## 热量在铁棒里怎么走

如果把一根铁棒的一端放进热水，温度变化大致服从热传导方程。平方和关系 $a^2 + b^2 = c^2$ 负责几何，而偏微分方程负责时间：

$$
\\frac{\\partial u}{\\partial t} = \\alpha \\nabla^2 u
$$

最简单的一步扩散可以用 $\\begin{pmatrix} 1 & 0 \\\\ 0 & 1 \\end{pmatrix}$ 这样的矩阵写成离散形式。`,

  `## 一封明信片的路

\`\`\`mermaid
sequenceDiagram
  participant U as 写信人
  participant A as 街角邮筒
  participant M as 分拣中心
  U->>A: 投进贴着邮票的信
  A->>M: 夜间班车转运
  M-->>A: 清晨派件
  A-->>U: 落在门垫上的问候
\`\`\`

从投递到拆开，一封平信通常要在路上跨过两三个夜晚。`,

  `## 搬家前的最后一个周末

- [x] 把冬天的被子抽真空收好
- [x] 给绿植换一批新土
- [ ] 退掉不再用的宽带
- [ ] 和老邻居吃顿饭

***最舍不得的***其实是从窗缝里吹进来的那阵风。`,

  `## 老街修理铺价目表

铜锁配钥匙收 \\| 竖线分隔（例：甲\\|乙），\`x \\| y\` 里的符号也要照抄：

| 项目 | 参考报价 | A | B | C | D | E | F |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 配铜钥 a\\|b | 15 | 1 | 2 | 3 | 4 | 5 | 6 |
| 修伞骨 | 20 | 9 | 8 | 7 | 6 | 5 | 4 |`,

  `## 街角的字与声

门口贴着新年贴纸：👨‍👩‍👧‍👦 🏮 🫖 👍🏽，小女孩一笔一画写着 é 和 é。

招牌上混着好几种字形：中文、English、١٢٣٤٥٦٧٨٩，还有一串老电话号码 x7f9a2b4c8d1e6f0a3b5c7d9e2f4a6b8c0d2e4f6a8b0c2e4f6a8b0c2e4f6a8b0c2e4。

> مرحبا بالعالم — 老板用阿拉伯语打招呼，又在旁边写上 **欢迎光临** 和 \`OPEN\`。
> > 里屋的便签条上画着两张清单：
> > - 明早进货
> >   - 红茶与 ~~咖啡豆~~ 茉莉花茶（附 [收据样式](https://example.com)）`,

  `## 一封旧备份里翻出的片段

笔记本里夹着一张用四反引号包起来的说明书：

\`\`\`\`md
子文档里的示例写法：
\`\`\`ts
const ready = true;
\`\`\`
\`\`\`\`

还有一段当年导出的一整行压缩记录：

\`\`\`
{"id":"01JXYZ","payload":[1,2,3,4,5,6,7,8,9,10],"data":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}
\`\`\`

以及随手记的草稿格式和一次小改动：

\`\`\`
plain text with  leading   spaces
    and indentation
\`\`\`

\`\`\`diff
- const draft = localStorage.getItem("draft");
+ const draft = await userData.readDraft();
\`\`\``,

  `## 日常账本里的两个数字

口袋里剩 $5 和 $10 纸币时只是普通的零钱，而课本里的 $x_1 + x_2 = 10$ 讲的却是未知数。

书页边角写着转义的 \\$100 和一行求和 $\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}$：

$$
\\begin{bmatrix} 1 & 2 & 3 \\\\ 4 & 5 & 6 \\\\ 7 & 8 & 9 \\end{bmatrix}
\\begin{pmatrix} x \\\\ y \\\\ z \\end{pmatrix}
=
\\begin{pmatrix} x + 2y + 3z \\\\ 4x + 5y + 6z \\\\ 7x + 8y + 9z \\end{pmatrix}
$$`,

  `## 从旧书签抄下来的地址

当年书签里存着 [assistant-ui][aui]，还有一张印在明信片背面的 https://example.com。

[aui]: https://www.assistant-ui.com

相册里还夹着两张照片——一张色彩鲜亮，另一张的底片早已遗失：

![春日的色卡](https://placehold.co/320x120/png)

![失落的旧底片](https://invalid.example/does-not-exist.png)

信封末尾有人用铅笔淡淡划了一道 <u>手写的下划线</u>，像怕惊动谁似的。`,
];

const REASONING_TEXT =
  "窗外刚下过雨，我在想那家老面馆是不是还开着。上次路过时老板说要搬到河对岸去，不知道这会儿新店的灶台热起来没有。";

const REASONING_REPLY = `## 雨后的河岸

转了两条街，远远就闻见面汤和葱花的香气。新店比原来宽敞些，老板娘还认得常客，隔着蒸汽挥手让人先进门躲雨。`;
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
  return `## 沿途的色与光

从几个不同地方收来的图：有些来自网络，有些是直接画好的矢量卡片。

### 远方的风景

![Seeded photo ${Math.random().toString(36).slice(2, 6)}](${remote[0]})

![HTTPS placeholder](${remote[1]})

### 矢量小卡片

![Vector badge](${svgCardUri(pick(["Vector SVG", "几何色卡", "Inline Card"]), "#111827", "#f9fafb")})

### 色块随记

![Coral PNG](data:image/png;base64,${SAMPLE_PNGS[0]})

![Blue PNG](data:image/png;base64,${SAMPLE_PNGS[1]})`;
};

const SLOW_REPLY = `## 煮一壶老茶的工夫

水刚开始冒蟹眼似的小泡时，厨房里只有**水壶轻响**。把陈年普洱掰下一角，*茶梗* 混着深褐色的叶片落进温过的盖碗，再沿杯壁细细注一道热水。

- 第一泡只醒茶，约莫十几秒便倒掉
- 第二泡开始，汤色从浅琥珀转成温润的深红
- 不必追求昂贵的茶器，一只干净的粗陶杯也很好

> 喝茶最要紧的不是名贵，而是肯坐下来，把一杯热茶从头到尾喝完。

或者顺手记一行小公式：$e^{i\\pi} + 1 = 0$，像一枚永远合得上的圆印章。

\`\`\`ts
export const steepSeconds = { first: 12, second: 20, third: 30 };
\`\`\`

窗外的雨停了。把空杯倒扣在竹垫上，残余的香气还会慢慢往上散，像一段没说完的话，终于也不必急着说完。`;

const FAST_REPLY = `## 一分钟快报

- 早高峰地铁 3 号线间隔已缩短至 3 分钟
- 城南花市的春梅提前一周上市
- 午后局部有短时阵雨，出门记得带伞

${REPLIES[1]}`;

const MARKDOWN_MEGA = `# 山河风物志 · 杂录

## 卷一 · 路上所见

### 字句之间

在渡口喝茶时随手写下 **粗重的墨迹**、*轻一点的批注*、***并排的感慨***，以及划去的 ~~旧日期~~ 和 \`kettle-07\` 的编号。手边放着一本 [旅行指南](https://www.assistant-ui.com "title")，封底印着 https://example.com。

#### 行程单

##### 北岸小站

###### 渡口茶棚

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

| 地名 | 里程 | 花费 |
| :--- | :---: | ---: |
| 青石镇 | \`a\\|b\` 岔路口 | 123 |
| 中文长句换行内容 | [link](https://example.com) | 4.5 |

行内写 $a^2+b^2=c^2$，另起一行推导如下：

$$
\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}
$$

\`\`\`python
def fib(n: int) -> int:
    return n if n < 2 else fib(n - 1) + fib(n - 2)
\`\`\`

\`\`\`mermaid
flowchart LR
  A[渡口] --> B{涨水了吗?}
  B -- 是 --> C[绕走山路]
  B -- 否 --> D[搭船过河]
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
  return `## 结果整理\n\n刚跑完的几件事都回话了，把有用的部分摘录在下面：\n\n${sections.join("\n\n")}${imageBlocks.length ? `\n\n### 顺手生成的图片\n\n${imageBlocks.join("\n\n")}` : ""}`;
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

What the browser/webview context running the demo model can observe (the model itself only sees the dump above, not this machine state — 这份记录直接从当前窗口的浏览器环境读取):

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

/** Native-script passages across major, minority and historical languages. */
type LocaleSample = {
  name: string;
  text: string;
  list: [string, string, string];
  rtl?: boolean;
};

const LOCALES: LocaleSample[] = [
  {
    name: "日本語",
    text: "夜明け前の港は静かで、水面に灯台の光がゆらゆらと揺れている。",
    list: [
      "朝の市場で魚を選ぶ",
      "古い地図を広げて街を歩く",
      "雨上がりのにおいを確かめる",
    ],
  },
  {
    name: "한국어",
    text: "새벽 안개가 걷히면 산 능선이 한 겹씩 드러나고, 마을에는 불이 켜진다.",
    list: [
      "따뜻한 국물 끓이기",
      "오래된 서점 구경하기",
      "달빛 아래 천천히 걷기",
    ],
  },
  {
    name: "Français",
    text: "Sous la pluie fine, les pavés de la vieille ville brillent comme des écailles.",
    list: [
      "Cueillir des châtaignes",
      "Lire une carte annotée",
      "Écouter la radio lointaine",
    ],
  },
  {
    name: "Español",
    text: "El viento del sur trae olor a azahar y voces de los patios abiertos.",
    list: [
      "Trazar una ruta costera",
      "Preparar café de olla",
      "Mirar las nubes cambiar",
    ],
  },
  {
    name: "Português",
    text: "A maré baixa descobre rochas cobertas de algas e pequenas poças de água clara.",
    list: [
      "Ouvir o rádio antigo",
      "Anotar os pássaros vistos",
      "Caminhar até o farol",
    ],
  },
  {
    name: "Deutsch",
    text: "Im Morgennebel erscheint der Wald schrittweise, als würde jemand ein Bild aufrollen.",
    list: [
      "Brot im Ofen backen",
      "Eine alte Karte falten",
      "Den Regen beobachten",
    ],
  },
  {
    name: "Русский",
    text: "За ночь снег припорошил тропинку, и первые следы оленей ведут к реке.",
    list: [
      "Растопить печь до рассвета",
      "Записать наблюдения в тетрадь",
      "Сварить горячий чай с травами",
    ],
  },
  {
    name: "Ελληνικά",
    text: "Στο λιμάνι του νησιού, τα καΐκια ταλαντεύονται απαλά στο φως του απογεύματος.",
    list: ["Ψάρεμα στην αυγή", "Περπάτημα στα στενά", "Παρατήρηση αστεριών"],
  },
  {
    name: "Tiếng Việt",
    text: "Sương sớm phủ trên bãi biển, tiếng mái chèo chạm vào mặt nước nghe rất khẽ.",
    list: [
      "Pha một ấm trà sen",
      "Đi qua chợ quê lúc sáng",
      "Nghe gió qua hàng tre",
    ],
  },
  {
    name: "ไทย",
    text: "ยามเช้าตลาดลอยเต็มไปด้วยเรือไม้ กลิ่นกาแฟและดอกไม้ลอยมาตามสายน้ำ",
    list: ["ตักบาตรยามเช้า", "เดินชมตลาดริมคลอง", "นั่งเรือดูพระอาทิตย์ตก"],
  },
  {
    name: "हिन्दी",
    text: "सुबह की धूप में नदी का पानी चाँदी की तरह चमकता है और नाविक अपनी डोरियाँ सँभालते हैं।",
    list: ["बाज़ार से फूल खरीदना", "मिट्टी के दीपक जलाना", "पुराने किले की दीवारें देखना"],
  },
  {
    name: "বাংলা",
    text: "বর্ষার পরে পুকুরের ধারে সবুজ ঘাস জনে, বিকেলের আলোয় জল ফোঁটায় ঝিলিমিলি করে।",
    list: [
      "ভোরে নদীর ঘাটে যাওয়া",
      "পুরোনো বইয়ের দোকান খুঁজে বের করা",
      "বৃষ্টির দিনে চা খাওয়া",
    ],
  },
  {
    name: "தமிழ்",
    text: "மழை நின்றதும் சாலையோர மரங்களின் இலைகளில் துளிகள் மின்னிக் கொண்டிருக்கின்றன.",
    list: [
      "காலையில் கோயில் கோபுரம் பார்த்தல்",
      "பழைய புத்தகங்கள் வாங்குதல்",
      "சூறாவளிக்குப் பிறகு வானம் பார்த்தல்",
    ],
  },
  {
    name: "తెలుగు",
    text: "ఉదయం వెలుగులో పొలాలు పచ్చని నాణేర్లవలె మెరిసిపోతాయి, చీమలు వరుసలో నడుస్తాయి.",
    list: ["మూగబోయిన పుస్తకాలు చదవడం", "చెట్ల నీడలో విశ్రమించడం", "పల్లెటూరు వీధులు చూడడం"],
  },
  {
    name: "മലയാളം",
    text: "മഴയത്ത് പാലത്തിന്റെ നിഴൽ വെള്ളത്തിൽ പതിയുന്നു. കാട്ടിൽ കാട്ടുവല്ലിയുടെ മണം പരത്തുന്നു.",
    list: ["പുഴയുടെ തീരത്ത് നടക്കുക", "പഴമയുള്ള കടകൾ കാണുക", "മഴക്കാലത്ത് ചായ കുടിക്കുക"],
  },
  {
    name: "Kiswahili",
    text: "Baada ya mvua kubwa, njia za kijiji zinakuwa safi na harufu ya udongo unaganda.",
    list: [
      "Kupanda mti wa matunda",
      "Kusoma barua za zamani",
      "Kutazama ng'ombe baharini",
    ],
  },
  {
    name: "Yorùbá",
    text: "Agbajo ọwọ́ la fi ń sọ̀ṣọ̀, àjọjọ ọwọ́ la fi ń sọ ayọ̀.",
    list: [
      "Kílọ Ọlọ́run ní ìrètí",
      "Kí ẹ̀gbọ́n ẹ̀wùn kẹ́yìn",
      "Ṣe ìwádìí ohun tuntun",
    ],
  },
  {
    name: "Cymraeg",
    text: "Mae'r niwl yn codi o'r cwm ar fore oer, a daw lleisiau'r defaid i glustiau'r dre.",
    list: [
      "Cerdded ar hyd y bryn",
      "Baker mesur o fara bara",
      "Darllen hanes y pentref",
    ],
  },
  {
    name: "Gàidhlig",
    text: "Tha an t-uisge a' tuiteam gu bog air na beinntean, agus tha na craobhan a' glasadh.",
    list: [
      "Dèan tì deas le lus",
      "Coimhead air a' choille",
      "Rach air chall san sgùrr",
    ],
  },
  {
    name: "Íslenska",
    text: "Ísland er land elds og íss, þar sem jöklar og fjöll mætast undir loftinu.",
    list: [
      "Hitta gamla vin á kaffihúsi",
      "Lesast skýljaljós á lofti",
      "Fara með bók um nóttina",
    ],
  },
  {
    name: "Davvisámegiella ",
    text: "Buorre beaivi! Mii leat Sámis, ja mii ovdánahttit min giella ja kultuvrra.",
    list: [
      "Viežžat bohccot vuođđun",
      "Čállit dievi doibmi",
      "Gulan buohccáiváldima",
    ],
  },
  {
    name: "Euskara ",
    text: "Itsas labarrean olatuak harri beltzen aurka jotzen dira, eta itsasbeak urrutira duħutzen du.",
    list: [
      "Goizu argiztapena ikusi",
      "Herriko liburu-dendan sartu",
      "Mendi bidean mendi-hastoak topatu",
    ],
  },
  {
    name: "አማርኛ ",
    text: "በሌሊቱ ዝናብ ከተማው ተጠርቶታል፤ በነጋው ጠዋት ቡና ወደ ቤቶች ይቀመሣል።",
    list: ["በገበታ ላይ ለመቀመጥ", "የቆንጆ መንገድ ጉዳይ መናገር", "ለወንድሞች መልክት መላክ"],
  },
  {
    name: "ქართული ",
    text: "მთებში ღამის სიცივე ჯერ კიდევ იგრძნობა, ხოლო ვაზის ყურძენი უკვე მოუმწიფარია.",
    list: [
      "ახალი ღვინის დაგემოვნება",
      "ძველი ეკლესიის ნახვა",
      "მთის ფერხულზე გასვლა",
    ],
  },
  {
    name: "Հայերեն ",
    text: "Արևամուտքին Արարատը մշուշի մեջ է կորչում, և քաղաքի ձայները խորանում են։",
    list: [
      "Կաթսա լավ հաց պատրաստել",
      "Հին ձեռագրերը բծախնդրել",
      "Լեռան ոտքով քայլել",
    ],
  },
  {
    name: "සිංහල ",
    text: "මම උදෑසනට පොකුණ වෙත යනවා. ගමේ පාරේ පිරිමි සෙල්ලම් කරනවා.",
    list: ["පොකුණ වෙත යාම", "පොකුණේ මල් නෙළීම", "කුඹුරෙන් නිවෙස්ට පැමිණීම"],
  },
  {
    name: "မြန်မာဘာသာ ",
    text: "နံနက်ခင်းတွင် မြစ်ကြီးပေါ်ကို နေရောင်ကျလာသည်။ ကျေးရွာသားများ လယ်ယာသို့ သွားကြသည်။",
    list: ["မြန်မာသီချင်းနားထောင်ခြင်း", "ရေတွင်းဘေးတွင် သစ်ပင်စိုက်ခြင်း", "နံနက်စစ်ခရီးထွက်ခြင်း"],
  },
  {
    name: "ភាសាខ្មែរ ",
    text: "នៅព្រឹកព្រលឹម ការដើរតាមផ្លូវភូមិតែងតែមានអារម្មណ៍ថ្មីជានិច្ច។",
    list: ["ដើរមើលប្រាសាទចាស់", "ញាំបាយជាមួយគ្រួសារ", "ស្តាប់សំឡេងចម្រៀងផ្ទះបាយ"],
  },
  {
    name: "ພາສາລາວ ",
    text: "ທຸກຄົນມາຮວມກັນຢູ່ບ້ານພວກເຮົາ ພ້ອມທັງຮຽນວັດທະນະທຳທ້ອງຖິ່ນ.",
    list: ["ຕື່ນຂຶ້ນມາເຮັດວຽກກ່ອນເຊົ້າ", "ຍ່າງຕາມທາງບ້ານຊົມວິວພູຜາ", "ນັ່ງຮັບຟັງສຽງຂັນທີ່ພາກພື້ນ"],
  },
  {
    name: "ᐃᓄᒃᑎᑐᑦ ",
    text: "ᓄᓇᖓᑦ ᖁᕐᓂᖅᑐᖅ, ᓴᓂᐊᒧᑦ ᑕᑯᓂᖅᐸᓪᓗᐊᑎᒍᑦ.",
    list: ["ᖃᕐᓂᖅ ᐊᕙᑎᓂᒃ ᓇᐃᓈᕐᓂᖅ", "ᐅᔾᔨᕐᓂᖅ ᖁᐊᕐᓂᖅ", "ᐊᓂᐊᑎᒍᑦ ᑎᑭᙵᓂᖅ"],
  },
  {
    name: "ᏣᎳᎩ ",
    text: "ᏙᎯᏄᎪ ᎤᏪᏍᏕ ᎦᏙᎯ ᎡᎶᎯ, ᏍᎩᏓ ᎤᏓᏢ ᎠᎴ ᎠᎹ ᎤᎾᏓᏩᏛ.",
    list: ["ᎠᎵᏍᎩᏍᏗ ᎦᏃᏥᎢᏍᏕᎢ", "ᏚᎬᏚᏛᎢ ᎠᏓᎵᏙᏢᎢ", "ᎤᎦᏔᎦᏘᏗ ᎡᎲᎢ"],
  },
  {
    name: "ꆈꌠ꒿ ",
    text: "ꆈꌠꅇꂷ ꊨꏦꃅꄹꎆ, ꑿꆈꌠꁍꁠꎔꇁꃨꀕ.",
    list: ["ꋍꑍꋒꃅꀕꇁꂘꅍ", "ꄔꆹꊖꆱꑍꋌꅐꇁ", "ꂘꆈꌠꅇꂷꌌꂘꊐ"],
  },
  {
    name: "Рунарунја ",
    text: "Монгол улс нутаг дэвсгэрээрээ уудам тал, хөх тэнгэртэй эх орон юм.",
    list: [
      "Сүү чанахад зөгий амсаад үлдээх",
      "Хаднаас гарсан хайрсан хаврын үдэшийг тэмдэглэх",
      "Нүүдэлчдийн дуунаар дараах дуунуудыг сонсох",
    ],
  },
  {
    name: "Монгол бичиг ",
    text: "ᠮᠣᠩᠭᠣᠯ ᠬᠡᠯᠡ ᠮᠥᠩᠭᠣᠯ ᠦᠨᠳᠦᠰᠦᠲᠡᠨ ᠦ ᠰᠤᠷᠪᠤᠯᠵᠢ ᠮᠥᠷᠲᠡᠭᠡ ᠪᠣᠯᠤᠨ᠎ᠠ᠃",
    list: ["ᠲᠡᠯᠡᠭᠡ ᠶᠢᠨ ᠰᠠᠭᠤᠯᠭ᠎ᠠ", "ᠨᠤᠲᠤᠭ ᠤᠨ ᠲᠠᠯ᠎ᠠ", "ᠮᠥᠷᠢᠨ ᠤᠵᠠᠢ"],
  },
  {
    name: "العربية ",
    text: "بعد انقشاع الغبار، ظهرت القافلة على حافة الصحراء وقد خفّ صوت الأجراس.",
    list: [
      "شرب قهوة الهيل عند الفجر",
      "تتبّع النجوم في مخيّم الواحة",
      "ترتيب أوراق المخطوطات القديمة",
    ],
    rtl: true,
  },
  {
    name: "فارسی ",
    text: "بادِ کوهستانی بو‌ی یاس را از باغ‌های دِرَه به کوچه‌های تنگ می‌رساند.",
    list: [
      "چای با بهارنارنج نوشیدن",
      "گفت‌وگو با کشاورزان روستا",
      "خواندن حافظ در شب مهتابی",
    ],
    rtl: true,
  },
  {
    name: "اردو ",
    text: "بارش کے بعد پرانے لاہور کی گلیاں گلاب اور مٹی کی خوشبو سے مہک اُٹھتی ہیں۔",
    list: [
      "فجر کی سبزی منڈی جانا",
      "دریا کے کنارے چائے پینا",
      "پرانی کتابوں کی حویلی دیکھنا",
    ],
    rtl: true,
  },
  {
    name: "עברית ",
    text: "אור הערב נופל על אבני הכותל והעיר מתמלאת קולות של צעדים ושירה.",
    list: [
      "לשתות תה עם נענע בשוק",
      "לקרוא פואמה של ביאליק",
      "לצאת לטיול בערבה בשחר",
    ],
    rtl: true,
  },
  {
    name: "ئۇيغۇرچە ",
    text: "تاغ ئېتەكلىرىدە كېچىلىك سالماق ئەڭ سېلىقلىق كەيپىياتقا تولدى.",
    list: [
      "چايخانىدا نان بىلەن چاي ئىچىش",
      "بازاردا قېزىل كېمەلەرنى كۆرۈش",
      "يول بويى قۇرۇلما توغرىلىرىنى ئاڭلاش",
    ],
    rtl: true,
  },
  {
    name: "پښتو ",
    text: "د غرونو له بادونو وروسته، د كلي غلیانې ته د سندرو غږ رسېږي.",
    list: [
      "د چاي دکان ته زيارت",
      "په دېوېارونو باندې د لمر سايې",
      "د زړو کيسه گوتونکو شنيدنه",
    ],
    rtl: true,
  },
  {
    name: "ދިވެހި ",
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
  return `### 🌐 四方之声 · Polyglot\n\n${lines.join("\n>\n")}`;
};

const rtlStressSection = (): string =>
  `### ⇄ 反向书写的河流\n\n${pick(LOCALES.filter((l) => l.rtl)).text}\n\n- ${pick(RTL_SNIPPETS)}\n- ${pick(RTL_SNIPPETS)}\n- \`const dir = "rtl";\` 夹在英文 LTR 与 **${pick(["مرحبا", "שלום", "سلام"])}** 之间\n\n| زبان | مقدار | کد |\n| --- | ---: | --- |\n| فارسی | ۱۲۳ | \`x = 1\` |\n| العربية | ٤٥٦ | \`y = 2\` |`;

const rareScriptsSection = (): string => {
  const pool = [...RARE_SCRIPTS];
  const items = Array.from({ length: 5 }, () => {
    const idx = Math.floor(Math.random() * pool.length);
    return pool.splice(idx, 1)[0]!;
  });
  return `### 远字集与古老的字形\n\n${items.map(([label, sample]) => `- **${label}**：${sample}`).join("\n")}\n\n> 组合附加符与包围符号：\`a\u0301\` ${pick(["a\u0301", "x\u20e3", "q\u0308", "n\u0303"])} · 标签旗序列 🏴󠁧󠁢󠁥󠁮󠁧󠁿 · 盲文点阵：${randomSymbols(10)}`;
};

const symbolStressSection = (): string =>
  `### ✦ 符号图谱 · Glyph atlas\n\n${randomSymbols(18)}\n\n\`\`\`text\n╔══════════════╦══════════╗\n║  ↺ ⟹ ◈ ⬡ ⚙  ║ ${randomSymbols(3).padEnd(9)} ║\n╠══════════════╬══════════╣\n║  ${randomSymbols(6)}   ║ ∞ ≠ ∇ ≈  ║\n╚══════════════╩══════════╝\n\`\`\`\n\n数学/货币/炼金术混排：$\\forall \\varepsilon > 0,\\ \\exists \\delta$ · ${randomSymbols(12)}`;

const polyglotArticle = (): string => {
  const sample = pick(LOCALES);
  const items = sample.list
    .map((item, i) => `${i + 1}. ${sample.rtl ? "\u200f" : ""}${item}`)
    .join("\n");
  return `## ${sample.name} · Polyglot specimen\n\n${rtlLine(sample)}\n\n${sample.rtl ? "\u200f" : ""}${sample.list[0]} — **${sample.list[1]}**\n\n${items}\n\n> ${rtlLine(sample)}\n\n\`\`\`text\ntags: [${sample.name.replace(/[^\p{L}\p{N}]+/gu, "-")}, showcase, polyglot]\n\`\`\``;
};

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
    `### 字与形\n\n混合样本：「${pick(TOPICS)}」与 **${pick(["fuchsia", "cobalt", "vermilion", "ochre"])}** 并排。\n\n> 组合音符：éêẽ · Emoji：${pick(["🦀", "🛰️", "🍜", "🪐", "🫧"])} · 长词：pneumonoultramicroscopicsilicovolcanoconiosis`,
  (topic) =>
    `### 旁白与引用\n\n> 「${topic}最迷人的地方，往往不在答案本身，而在你第一次意识到自己问错了问题。」\n>\n> —— 一段虚构的访谈记录（${int(1960, 2026)}）\n\n延伸读法：先读**结论**，再回头看方法，最后质疑前提。`,
  () =>
    `### 流程示意\n\n\`\`\`mermaid\nflowchart ${pick(["LR", "TD"])}\n  A[采集] --> B{过滤}\n  B -->|保留 ${int(50, 95)}%| C[聚合]\n  B -->|丢弃| D[归档]\n  C --> E[输出]\n\`\`\``,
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
    ? `## ${pick(["即兴观察", "片刻观察", "样本报告", "随手拆解"])} · ${topic}`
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
  if (includesAny(["polyglot", "multilingual", "多语言", "多语", "语种"]))
    return text(
      composeReply("") +
        "\n\n" +
        polyglotArticle() +
        "\n\n" +
        rtlStressSection() +
        "\n\n" +
        rareScriptsSection() +
        "\n\n" +
        symbolStressSection(),
    );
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
