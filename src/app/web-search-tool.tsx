import {
  useToolArgsStatus,
  type ToolCallMessagePartProps,
  type Toolkit,
} from "@assistant-ui/react";
import { useTranslation } from "react-i18next";
import {
  WebSearch,
  type WebSearchResult,
} from "@/components/assistant-ui/elements/web-search";

type SearchArgs = { query?: string };
type SearchResult = { results?: WebSearchResult[]; error?: string };

/** Renders a `web_search` tool call: the query pill streams in, results land
 * one by one as the provider returns them. The call runs in the runtime's
 * streamText loop against the chosen search source; this is the renderer. */
function WebSearchToolUI({
  args,
  result,
  isError,
  status,
}: ToolCallMessagePartProps<SearchArgs, SearchResult>) {
  const { t } = useTranslation();
  const { propStatus } = useToolArgsStatus<SearchArgs>();

  if (status.type === "incomplete") return null;

  // A failed call shows the pill with a reason rather than vanishing. A
  // rate limit and the per-turn budget are actionable, so they get their own
  // copy instead of the generic failure label.
  const results = isError ? [] : (result?.results ?? []);
  const reason = result?.error ?? "";
  const error = isError
    ? /rate limit|\b429\b/i.test(reason)
      ? t("search.rateLimited")
      : /budget/i.test(reason)
        ? t("search.budget")
        : t("webSearch.failed")
    : undefined;
  return (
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
      searching={status.type === "running" || status.type === "requires-action"}
      cycle={0}
      error={error}
      collapsible
      defaultOpen={false}
    />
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
