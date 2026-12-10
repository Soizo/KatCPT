/* oxlint-disable react/only-export-components -- The renderer ships beside its tool definition and toolkit entry. */
import {
  useToolArgsStatus,
  type ToolCallMessagePartProps,
  type Toolkit,
} from "@assistant-ui/react";
import { jsonSchema, tool } from "ai";
import { LinkIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ShimmerLabel } from "@/components/assistant-ui/elements/surfaces";
import { EmojiText } from "./emoji-text";
import { errorMessage } from "./error-message";
import { ToolCard } from "./tool-card";
import { readPage, type PageCondense } from "./webfetch";

type WebFetchOptions = {
  /** The focus-aware read; the runtime closes over the session's model. */
  condense?: PageCondense;
};

/** What the model calls; the description is part of the cached prompt prefix,
 * so it stays static. */
export const createWebFetchTool = (options: WebFetchOptions = {}) =>
  tool({
    description:
      "Read a web page and return its main content as markdown. Use it when the user gives you a URL, or after a search when you need the page itself. Pass focus with the specific detail you need to get only the relevant passages; omit it to read the page whole. It cannot run scripts. If a site's bot check blocks the read, use web_search on the page title or a mirror instead of retrying.",
    inputSchema: jsonSchema<{ url: string; focus?: string }>({
      type: "object",
      properties: {
        url: { type: "string", description: "Absolute http(s) URL" },
        focus: {
          type: "string",
          description:
            "The specific question or detail to pull from the page; omit to read the whole article",
        },
      },
      required: ["url"],
    }),
    // A failed read is a plain result: the tool-failure path is for providers.
    execute: async ({ url, focus }) => {
      try {
        return await readPage(url, focus, options.condense);
      } catch (e) {
        return { error: errorMessage(e) };
      }
    },
  });

export const webFetchTool = createWebFetchTool();

type FetchArgs = { url?: string };
type FetchResult = {
  title?: string;
  domain?: string;
  markdown?: string;
  error?: string;
};

const PREVIEW_CHARS = 600;

/** The preview stays plain text: a 600-char slice of markdown would render
 * broken blocks, and the full page is already in the model's context. */
const previewParagraphs = (markdown: string | undefined): string[] =>
  (markdown ?? "")
    .slice(0, PREVIEW_CHARS)
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.replace(/\s+/g, " ").trim())
    .filter((paragraph) => paragraph.length > 0);

const hostnameOf = (url: string | undefined): string | undefined => {
  if (!url) return undefined;
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
};

/** The card mirrors the WebSearch surface: a domain pill, a status line and a
 * fold with the page preview. */
function WebFetchCard({
  domain,
  title,
  markdown,
  error,
  failed,
  reading,
  className,
}: {
  domain?: string;
  title?: string;
  markdown?: string;
  error?: string;
  failed: boolean;
  reading: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const paragraphs = previewParagraphs(markdown);

  return (
    <ToolCard
      slot="web-fetch"
      icon={<LinkIcon className="text-muted-foreground size-3 shrink-0" />}
      detail={domain ?? t("webFetch.urlPlaceholder")}
      trailing={
        title ? (
          <span className="text-foreground/90 min-w-0 truncate text-xs">
            <EmojiText text={title} />
          </span>
        ) : undefined
      }
      status={
        failed ? (
          <span className="fade-in animate-in text-destructive duration-300">
            {t("webFetch.failed")}
          </span>
        ) : reading ? (
          <ShimmerLabel className="relative inline-block leading-none">
            {t("webFetch.reading")}
          </ShimmerLabel>
        ) : (
          <span className="fade-in animate-in duration-300">
            {t("webFetch.read", { domain: domain ?? "" })}
          </span>
        )
      }
      className={className}
    >
      <div className="flex flex-col gap-2">
        {error ? <p className="text-destructive text-xs">{error}</p> : null}
        {paragraphs.length > 0 ? (
          paragraphs.map((paragraph, index) => (
            <p
              key={index}
              className="text-muted-foreground text-xs leading-relaxed"
            >
              {paragraph}
            </p>
          ))
        ) : !failed ? (
          <p className="text-muted-foreground text-xs">{t("webFetch.empty")}</p>
        ) : null}
      </div>
    </ToolCard>
  );
}

/** Renders a `webfetch` call: the domain pill streams in while the request
 * runs, then the page title and its first paragraphs fold under it. */
function WebFetchToolUI({
  args,
  result,
  isError,
  status,
}: ToolCallMessagePartProps<FetchArgs, FetchResult>) {
  const { propStatus } = useToolArgsStatus<{ url: string }>();

  if (status.type === "incomplete") return null;

  const failed = isError || Boolean(result?.error);
  const reading =
    propStatus.url === "streaming" ||
    status.type === "running" ||
    status.type === "requires-action";

  return (
    <WebFetchCard
      // Standalone parts have no outer margin, so space them from neighbours;
      // the stock card caps at max-w-sm, which crowds long page titles.
      className="my-2 max-w-none"
      domain={result?.domain ?? hostnameOf(args.url)}
      title={result?.title}
      markdown={result?.markdown}
      error={result?.error}
      failed={failed}
      reading={reading}
    />
  );
}

/** Backend entry: the page read runs in the runtime's streamText loop, and
 * this file is its standalone renderer. */
export const webFetchToolkit: Toolkit = {
  webfetch: {
    type: "backend",
    display: "standalone",
    render: WebFetchToolUI,
  },
};
