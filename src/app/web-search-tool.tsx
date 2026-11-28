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
type SearchResult = { results?: WebSearchResult[] };

/** Renders a `web_search` tool call: the query pill streams in, results land
 * one by one as the provider returns them. UI only today — no search runs. */
function WebSearchToolUI({
  args,
  result,
  isError,
  status,
}: ToolCallMessagePartProps<SearchArgs, SearchResult>) {
  const { t } = useTranslation();
  const { propStatus } = useToolArgsStatus<SearchArgs>();

  if (status.type === "incomplete") return null;

  // A failed call shows the pill with no sources rather than vanishing.
  const results = isError ? [] : (result?.results ?? []);
  return (
    <WebSearch
      query={
        propStatus.query === "streaming"
          ? t("webSearch.queryPlaceholder")
          : (args.query ?? "")
      }
      results={results}
      visibleResults={results.length}
      searching={status.type === "running" || status.type === "requires-action"}
      cycle={0}
    />
  );
}

/** Backend entry with only a renderer: the call executes elsewhere (later,
 * a real search provider); nothing is exposed to the model from here.
 * Standalone so the results show in the reply, not inside the tool trace. */
export const webSearchToolkit: Toolkit = {
  web_search: {
    type: "backend",
    display: "standalone",
    render: WebSearchToolUI,
  },
};
