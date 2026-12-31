import type { Toolkit } from "@assistant-ui/react";
import { webFetchToolkit } from "./webfetch-tool";
import { webSearchToolkit } from "./web-search-tool";
import { gitToolkit, pythonToolkit } from "./python-tool";
import { githubToolkit } from "./github-tool";
import { mailToolkit } from "./mail-tool";
import { gmailToolkit } from "./gmail-tool";
import { filesToolkit } from "./files-tool";
import { recallToolkit } from "./recall-tool";
import { mediaToolkit } from "./media-tool";
import { questionToolkit } from "./question-tool";

/** Every tool renderer the chat mounts; the model-facing definitions live in
 * the runtime. */
export const appToolkit: Toolkit = {
  ...webSearchToolkit,
  ...webFetchToolkit,
  ...pythonToolkit,
  ...gitToolkit,
  ...githubToolkit,
  ...mailToolkit,
  ...gmailToolkit,
  ...filesToolkit,
  ...recallToolkit,
  ...mediaToolkit,
  ...questionToolkit,
};
