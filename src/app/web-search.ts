/** The model-facing web_search tool; its card lives in web-search-tool.tsx. */

import { jsonSchema, tool } from "ai";
import { DEMO_SEARCH_RESULTS } from "./demo-provider";
import { searchWeb } from "./exa-search";
import i18n from "./i18n";
import type { Provider } from "./user-data";

/** The free Exa endpoint is shared and rate limited. One research turn that
 * keeps fanning out queries spends its budget, so stop before every call is a
 * 429 and tell the model to answer with the sources it already has. */
export const MAX_SEARCHES_PER_RUN = 8;

/** One run's web_search tool: the execute closure captures the run's provider
 * and its own search counter, never the schema, so opening another
 * conversation does not invalidate the cached prefix. */
export const createWebSearchTool = (provider: Provider) => {
  let searchCalls = 0;
  return tool({
    description:
      "Search the web for current information. Returns sources with title, url and an excerpt of content; use webfetch on a URL when the full page matters. limit sets how many new sources to return (1-40, default 8); values above 40 are capped. Repeating the same query returns the next batch, up to 100 sources per query; refine the query after that. The provider is rate limited: keep to a few focused queries per turn instead of fanning out many similar ones.",
    inputSchema: jsonSchema<{
      query: string;
      limit?: number;
    }>({
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "The search query",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 40,
          description: "New sources to return (1-40, default 8)",
        },
      },
      required: ["query"],
    }),
    execute: async ({ query, limit }) => {
      if (provider.format === "demo") return { results: DEMO_SEARCH_RESULTS };
      if (searchCalls >= MAX_SEARCHES_PER_RUN)
        throw new Error(
          i18n.t("search.budgetModel", {
            count: MAX_SEARCHES_PER_RUN,
          }),
        );
      searchCalls++;
      return { results: await searchWeb(query, limit) };
    },
  });
};
