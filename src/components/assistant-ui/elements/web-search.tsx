"use client";

import { useState, type ComponentProps, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDownIcon, SearchIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { EmojiText } from "@/app/emoji-text";
import {
  CollapsibleContent,
  CollapsibleRoot,
  CollapsibleTrigger,
} from "./collapsible-root";
import { field, mono, ShimmerLabel } from "./surfaces";
import { take } from "../utils/range";

export interface WebSearchResult {
  title: string;
  domain: string;
  url?: string;
}

/** A source's real favicon from Yandex, over its initial: the letter shows
 * until the image loads, and stays if it never does, so no broken image. */
function Favicon({ domain }: { domain: string }) {
  const [status, setStatus] = useState<"loading" | "loaded" | "failed">(
    "loading",
  );
  return (
    <span className="bg-foreground/[0.06] text-muted-foreground relative flex size-4 shrink-0 items-center justify-center overflow-hidden rounded text-[9px] font-medium">
      {status !== "loaded" && domain.charAt(0).toUpperCase()}
      {status !== "failed" && (
        <img
          src={`https://favicon.yandex.net/favicon/${domain}`}
          alt=""
          loading="lazy"
          onLoad={() => setStatus("loaded")}
          onError={() => setStatus("failed")}
          className={cn(
            "absolute inset-0 size-4 object-contain",
            status === "loading" && "opacity-0",
          )}
        />
      )}
    </span>
  );
}

export function WebSearch({
  query,
  results,
  visibleResults,
  searching,
  cycle,
  error,
  collapsible = false,
  defaultOpen = false,
  className,
  ...props
}: Omit<
  ComponentProps<"div">,
  | "children"
  | "query"
  | "results"
  | "visibleResults"
  | "searching"
  | "cycle"
  | "error"
> & {
  query: string;
  results: readonly WebSearchResult[];
  visibleResults: number;
  searching: boolean;
  cycle: number;
  error?: string;
  collapsible?: boolean;
  defaultOpen?: boolean;
}) {
  const { t } = useTranslation();

  const pill = (
    <span
      className={cn(
        field,
        "text-foreground/70 inline-flex w-fit items-center gap-1.5 rounded-full px-3.5 py-2 text-xs",
      )}
    >
      <SearchIcon className="text-muted-foreground size-3" />
      {query}
    </span>
  );

  const status = (
    <div className="text-muted-foreground text-xs">
      {searching ? (
        <ShimmerLabel className="relative inline-block leading-none">
          {t("webSearch.searching")}
        </ShimmerLabel>
      ) : (
        <span
          className={cn(
            "fade-in animate-in duration-300",
            error && "text-destructive",
          )}
        >
          {error ??
            (results.length === 0
              ? t("webSearch.noSources")
              : t("webSearch.readSources", { count: results.length }))}
        </span>
      )}
    </div>
  );

  const rows = (
    <div
      className={cn(
        "flex flex-col",
        // Reserve slots only while results are landing, not before any exist.
        searching && results.length > 0 && "min-h-[5.75rem]",
      )}
    >
      {take(results, visibleResults).map((result, index) => {
        // A source with a URL renders as a link the app opens externally.
        const Tag = result.url ? "a" : "div";
        return (
          <Tag
            // The list is append-only, so the index is stable; domains repeat.
            key={`${cycle}-${index}`}
            {...(result.url ? { href: result.url } : {})}
            className="fade-in slide-in-from-bottom-1 animate-in fill-mode-both hover:bg-foreground/[0.03] -mx-2.5 flex items-center gap-2.5 rounded-xl px-2.5 py-1.5 transition-colors duration-300"
          >
            <Favicon domain={result.domain} />
            <span className="text-foreground/90 min-w-0 flex-1 truncate text-[13.5px]">
              <EmojiText text={result.title} />
            </span>
            <span className={cn(mono, "text-muted-foreground shrink-0")}>
              {result.domain}
            </span>
          </Tag>
        );
      })}
    </div>
  );

  if (!collapsible) {
    return (
      <div
        data-slot="web-search"
        className={cn("flex w-full max-w-sm flex-col gap-2.5", className)}
        {...props}
      >
        {pill}
        {status}
        {rows}
      </div>
    );
  }

  return (
    <CollapsibleRoot
      data-slot="web-search"
      defaultOpen={defaultOpen}
      className={cn("flex w-full max-w-sm flex-col gap-2.5", className)}
      style={{ "--animation-duration": "200ms" } as CSSProperties}
      {...props}
    >
      <CollapsibleTrigger className="group/trigger flex w-fit max-w-full items-center gap-2.5 text-start">
        {pill}
        {status}
        <ChevronDownIcon
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground",
            "transition-transform duration-(--animation-duration) ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none",
            "-rotate-90",
            "group-data-open/trigger:rotate-0",
            "group-data-panel-open/trigger:rotate-0",
          )}
        />
      </CollapsibleTrigger>
      <CollapsibleContent
        className={cn(
          // Widen the clip box to the rows' bleed so their rounded hover
          // corners are not cut square by overflow-hidden.
          "-mx-2.5 px-2.5",
          "relative overflow-hidden text-sm outline-none",
          "ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:animate-none",
          "data-closed:animate-collapsible-up",
          "data-open:animate-collapsible-down",
          "data-closed:fill-mode-forwards",
          "data-closed:pointer-events-none",
          "[--tw-duration:var(--animation-duration)]",
        )}
      >
        {rows}
      </CollapsibleContent>
    </CollapsibleRoot>
  );
}
