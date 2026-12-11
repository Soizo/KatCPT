import {
  useToolArgsStatus,
  type ToolCallMessagePartProps,
  type Toolkit,
} from "@assistant-ui/react";
import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import {
  WebSearch,
  type WebSearchResult,
} from "@/components/assistant-ui/elements/web-search";
import { searchProgress, subscribeSearchProgress } from "./search-progress";

type SearchArgs = { query?: string };
type SearchResult = { results?: WebSearchResult[]; error?: string };

/** Renders a `web_search` tool call: the query pill streams in, results land
 * one by one as the provider returns them. The call runs in the runtime's
 * streamText loop against the search chain; this is the renderer. While the
 * call runs, one quiet line names the sources tried so far; it disappears
 * with the run and never enters the transcript. */
function WebSearchToolUI({
  args,
  result,
  isError,
  status,
  toolCallId,
}: ToolCallMessagePartProps<SearchArgs, SearchResult>) {
  const { t } = useTranslation();
  const { propStatus } = useToolArgsStatus<SearchArgs>();
  const progress = useSyncExternalStore(subscribeSearchProgress, () =>
    searchProgress(toolCallId),
  );

  if (status.type === "incomplete") return null;

  // A failed call shows the pill with a reason rather than vanishing. The
  // quota copy fits only when every attempt died on quota; a mixed chain
  // failure keeps the generic label and the aggregated reasons.
  const results = isError ? [] : (result?.results ?? []);
  const reason = result?.error ?? "";
  const running =
    status.type === "running" || status.type === "requires-action";
  const error = isError
    ? reason.split("; ").every((part) => /rate limit|\b429\b/i.test(part))
      ? t("search.rateLimited")
      : t("webSearch.failed")
    : undefined;
  return (
    <>
      {running && progress && (
        <p
          className="text-muted-foreground/60 px-1 text-xs"
          data-slot="aui_search-progress"
        >
          {progress}
        </p>
      )}
      <WebSearch
        // Standalone parts have no outer margin, so space them from neighbours;
        // the stock card caps at max-w-sm, which crowds long sources.
        className="my-2 max-w-none"
        query={
          propStatus.query === "streaming"
            ? t("webSearch.queryPlaceholder")
            : (args.query ?? "")
        }
        results={results}
        visibleResults={results.length}
        searching={running}
        cycle={0}
        error={error}
        collapsible
        defaultOpen={false}
      />
    </>
  );
}

/** Backend entry: the call executes in the runtime's streamText loop against
 * the chosen search source, and this file is its standalone renderer.
 * Standalone so the results show in the reply, not inside the tool trace. */
export const webSearchToolkit: Toolkit = {
  web_search: {
    type: "backend",
    display: "standalone",
    render: WebSearchToolUI,
  },
};
