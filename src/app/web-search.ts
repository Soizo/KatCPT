/** The model-facing web_search tool; its card lives in web-search-tool.tsx. */

import { jsonSchema, tool } from "ai";
import { DEMO_SEARCH_RESULTS } from "./demo-provider";
import { resolveSearchProvider } from "./search-provider";
import type { Provider } from "./user-data";

/** One run's web_search tool: the execute closure captures the run's provider,
 * never the schema, so opening another conversation does not invalidate the
 * cached prefix. The source is resolved per call, so a Preferences change takes
 * effect without touching the prefix. There is no per-turn search cap; the
 * source's own rate handling (e.g. Exa's 429 cooldown) is the only governor. */
export const createWebSearchTool = (provider: Provider) =>
  tool({
    description:
      "Search the web for current information. Returns sources with title, url and an excerpt of content; use webfetch on a URL when the full page matters. limit sets how many sources to return (1-40, default 8); values above 40 are capped.",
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
          description: "Sources to return (1-40, default 8)",
        },
      },
      required: ["query"],
    }),
    execute: async ({ query, limit }) => {
      if (provider.format === "demo") return { results: DEMO_SEARCH_RESULTS };
      return {
        results: await (await resolveSearchProvider()).search(query, limit),
      };
    },
  });
