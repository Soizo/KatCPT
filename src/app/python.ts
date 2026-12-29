/** Model-facing tool definitions for the Python sandbox and the workspace's
 * git repository. The closures capture the current agent and session; the
 * descriptions and schemas stay static so the cached prompt prefix does not
 * change between runs. */

import { invoke } from "@tauri-apps/api/core";
import { jsonSchema, tool } from "ai";
import { errorMessage } from "./error-message";
import { runPython, type PythonResult } from "./python-sandbox";
import { profileForSession } from "./session-index";

export type PythonArgs = { code: string };

export type PythonToolResult = PythonResult & {
  /** The session's workspace, so a transcript card can read its files later. */
  agent: string;
  session: string;
};

const PYTHON_DESCRIPTION = `Run Python 3.14 in this conversation's workspace. Use it for exact text generation (for example repeating a word a hundred times), arithmetic, statistics, simulations, date math, data parsing and plots. The interpreter is sandboxed: no internet, and only the workspace exists as files. print() output and the value of the final expression are returned. Open matplotlib figures are saved automatically as PNG files. numpy, matplotlib and sympy are installed; pandas and scipy are not. Use English text in plot labels: the bundled font has no CJK glyphs. Files you write persist in the workspace for later turns; user modules and environment changes are reset between runs, so use relative paths and pass state through files. To show an image in your reply, save it in the workspace and reference it as ![description](/workspace/<path>).`;

const PYTHON_SCHEMA = jsonSchema<PythonArgs>({
  type: "object",
  properties: {
    code: {
      type: "string",
      description: "Python source to run in the workspace.",
    },
  },
  required: ["code"],
});

export const pythonTool = ({
  agent,
  session,
}: {
  agent: string;
  session: string;
}) =>
  tool({
    description: PYTHON_DESCRIPTION,
    inputSchema: PYTHON_SCHEMA,
    execute: async ({ code }, { abortSignal }) => {
      try {
        const result = await runPython({
          agent,
          session,
          code,
          signal: abortSignal,
        });
        return { ...result, agent, session };
      } catch (cause) {
        return {
          stdout: "",
          stderr: "",
          error: errorMessage(cause),
          files: [],
          deleted: [],
          skipped: [],
          durationMs: 0,
          agent,
          session,
        };
      }
    },
  });

export type GitAction = "status" | "diff" | "log" | "commit" | "restore";

export type GitArgs = {
  action: GitAction;
  message?: string;
  paths?: string[];
  staged?: boolean;
  limit?: number;
  revision?: string;
};

export type GitToolResult = { output?: string; error?: string };

const GIT_DESCRIPTION = `Manage the git repository in this conversation's workspace. Actions: status (working tree and branch), diff (unstaged changes; set staged for the index), log (recent commits), commit (stage all changes, or only the given paths, and commit with message), restore (discard uncommitted changes for the given paths, or everything when paths is omitted, returning them to revision or HEAD). Commit before restoring changes you need. There are no remotes, so nothing is pushed or fetched.`;

const GIT_SCHEMA = jsonSchema<GitArgs>({
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: ["status", "diff", "log", "commit", "restore"],
      description: "Which git operation to run.",
    },
    message: {
      type: "string",
      description: "Commit message, for the commit action.",
    },
    paths: {
      type: "array",
      items: { type: "string" },
      description:
        "Workspace-relative paths. Omit for the whole workspace where the action allows it.",
    },
    staged: {
      type: "boolean",
      description: "For diff, compare the index with the last commit.",
    },
    limit: {
      type: "integer",
      description: "For log, how many commits to show (default 20).",
    },
    revision: {
      type: "string",
      description: "For restore, the commit to restore from (default HEAD).",
    },
  },
  required: ["action"],
});

export const gitTool = ({
  agent,
  session,
}: {
  agent: string;
  session: string;
}) =>
  tool({
    description: GIT_DESCRIPTION,
    inputSchema: GIT_SCHEMA,
    execute: async (input): Promise<GitToolResult> => {
      try {
        const output = await invoke<string>("workspace_git", {
          agent,
          session,
          action: input.action,
          message: input.message ?? "",
          paths: input.paths ?? [],
          staged: input.staged ?? false,
          limit: input.limit ?? 0,
          revision: input.revision ?? "",
          profile: profileForSession(session),
        });
        return { output };
      } catch (cause) {
        return {
          error: errorMessage(cause),
        };
      }
    },
  });
