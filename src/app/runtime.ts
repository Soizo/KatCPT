import {
  CompositeAttachmentAdapter,
  SimpleImageAttachmentAdapter,
  SimpleTextAttachmentAdapter,
  type ChatModelAdapter,
} from "@assistant-ui/react";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Mock model: streams a random markdown showcase reply to demo rendering. */
export const mockModel: ChatModelAdapter = {
  async *run({ abortSignal, context }) {
    // The composer's model selector registers its pick as context.config.
    const modelName = context.config?.modelName ?? "none";
    const effort = context.config?.reasoningEffort;
    const selection = effort ? `${modelName} (${effort})` : modelName;

    const replies = [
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

> Tables come from remark-gfm, which is enabled by default.

Selected model: ${selection}.`,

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

Nested emphasis also works: ***bold and italic together***, and footnotes are a GFM extra we have not enabled.

Selected model: ${selection}.`,
    ];

    const reply = replies[Math.floor(Math.random() * replies.length)];

    for (let i = 0; i < reply.length; i += 2) {
      if (abortSignal.aborted) return;
      await sleep(10);
      yield {
        content: [{ type: "text" as const, text: reply.slice(0, i + 2) }],
      };
    }
  },
};

/** Without an attachment adapter the composer accepts files and silently drops them. */
export const runtimeOptions = {
  adapters: {
    attachments: new CompositeAttachmentAdapter([
      new SimpleImageAttachmentAdapter(),
      new SimpleTextAttachmentAdapter(),
    ]),
  },
};
