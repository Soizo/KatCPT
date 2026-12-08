/* oxlint-disable react/only-export-components -- The renderer ships beside its tool definition and toolkit entry. */
import {
  useToolArgsStatus,
  type ToolCallMessagePartProps,
  type Toolkit,
} from "@assistant-ui/react";
import { jsonSchema, tool } from "ai";
import { ChevronDownIcon, LinkIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import {
  CollapsibleContent,
  CollapsibleRoot,
  CollapsibleTrigger,
} from "@/components/assistant-ui/elements/collapsible-root";
import {
  field,
  mono,
  ShimmerLabel,
} from "@/components/assistant-ui/elements/surfaces";
import { EmojiText } from "./emoji-text";
import { fetchPage } from "./webfetch";

/** What the model calls; the description is part of the cached prompt prefix,
 * so it stays static. */
export const webFetchTool = tool({
  description:
    "Read a web page and return its main content as markdown. Use it when the user gives you a URL, or after a search when you need the page itself; it cannot run scripts and returns text only.",
  inputSchema: jsonSchema<{ url: string }>({
    type: "object",
    properties: {
      url: { type: "string", description: "Absolute http(s) URL" },
    },
    required: ["url"],
  }),
  // A failed read is a plain result: the tool-failure path is for providers.
  execute: async ({ url }) => {
    try {
      return await fetchPage(url);
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  },
});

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

  const pill = (
    <span
      className={cn(
        field,
        "text-foreground/70 inline-flex w-fit max-w-full items-center gap-1.5 rounded-full px-3.5 py-2 text-xs",
      )}
    >
      <LinkIcon className="text-muted-foreground size-3 shrink-0" />
      <span className={cn(mono, "truncate")}>
        {domain ?? t("webFetch.urlPlaceholder")}
      </span>
    </span>
  );

  const statusLine = (
    <div className="text-muted-foreground text-xs">
      {failed ? (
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
      )}
    </div>
  );

  return (
    <CollapsibleRoot
      data-slot="web-fetch"
      defaultOpen={false}
      className={cn("flex w-full max-w-sm flex-col gap-2.5", className)}
    >
      <CollapsibleTrigger className="group/trigger flex w-full items-start gap-2.5 text-start">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
          <div className="flex max-w-full items-center gap-2">
            {pill}
            {title ? (
              <span className="text-foreground/90 min-w-0 truncate text-[13.5px]">
                <EmojiText text={title} />
              </span>
            ) : null}
          </div>
          {statusLine}
        </div>
        <ChevronDownIcon
          className={cn(
            "text-muted-foreground mt-2 size-3.5 shrink-0",
            "transition-transform duration-200 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none",
            "-rotate-90",
            "group-data-open/trigger:rotate-0",
            "group-data-panel-open/trigger:rotate-0",
          )}
        />
      </CollapsibleTrigger>
      <CollapsibleContent
        className={cn(
          "-mx-2.5 px-2.5",
          "relative overflow-hidden text-sm outline-none",
          "ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:animate-none",
          "data-closed:animate-collapsible-up",
          "data-open:animate-collapsible-down",
          "data-closed:fill-mode-forwards",
          "data-closed:pointer-events-none",
          "[--tw-duration:200ms]",
        )}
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
            <p className="text-muted-foreground text-xs">
              {t("webFetch.empty")}
            </p>
          ) : null}
        </div>
      </CollapsibleContent>
    </CollapsibleRoot>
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
