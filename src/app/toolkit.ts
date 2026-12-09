import type { Toolkit } from "@assistant-ui/react";
import { webFetchToolkit } from "./webfetch-tool";
import { webSearchToolkit } from "./web-search-tool";
import { gitToolkit, pythonToolkit } from "./python-tool";
import { githubToolkit } from "./github-tool";
import { filesToolkit } from "./files-tool";
import { mediaToolkit } from "./media-tool";
import { recallToolkit } from "./recall-tool";

/** Every tool renderer the chat mounts; the model-facing definitions live in
 * the runtime. */
export const appToolkit: Toolkit = {
  ...webSearchToolkit,
  ...webFetchToolkit,
  ...pythonToolkit,
  ...gitToolkit,
  ...githubToolkit,
  ...filesToolkit,
  ...mediaToolkit,
  ...recallToolkit,
};
