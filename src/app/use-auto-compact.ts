/** The auto-compact trigger: once a settled turn's prompt outgrows the
 * working budget, run /compact through the same run state as the manual path. */

import { useEffect, useRef } from "react";
import type { useAui } from "@assistant-ui/react";
import type { CommandRun } from "./command-run";
import { beginRun } from "./command-execution";
import { compactConversation } from "./compact";
import { errorMessage } from "./error-message";
import { modelContextWindow } from "./model-catalog";
import { readRunUsage } from "./run-usage";
import {
  isCompactionCheckpoint,
  messagesSinceCompaction,
  toModelMessages,
} from "./runtime";
import {
  compactBudget,
  estimateModelTokens,
  PROMPT_OVERHEAD_TOKENS,
} from "./token-budget";

export function useAutoCompact(
  aui: ReturnType<typeof useAui>,
  autoCompact: boolean,
  threadId: string | undefined,
  isRunning: boolean,
  messageCount: number,
  runRef: { current: AbortController | null },
  setRun: (run: CommandRun | null) => void,
) {
  const autoTried = useRef<string | null>(null);

  // The provider reports the exact prompt it just saw. Once a turn settles
  // and that prompt outgrows the working budget, compact before the next
  // turn grows it further. The manual /compact path owns the same run state,
  // so the composer shows the same indicator and Stop control.
  useEffect(() => {
    if (!autoCompact || isRunning || !threadId || runRef.current) return;
    const state = aui.thread.getState();
    if (state.isRunning) return;
    const last = state.messages.at(-1);
    if (!last || last.role !== "assistant" || last.status?.type !== "complete")
      return;
    if (isCompactionCheckpoint(last) || autoTried.current === last.id) return;

    const config = aui.modelContext.getModelContext().config as
      { providerId?: string; modelId?: string; modelName?: string } | undefined;
    const providerId = config?.providerId;
    const modelId = config?.modelId ?? config?.modelName;
    const window =
      providerId && modelId
        ? modelContextWindow(providerId, modelId)
        : undefined;
    const usage = readRunUsage(threadId);
    const tokens =
      usage?.inputTokens ??
      estimateModelTokens(
        toModelMessages(messagesSinceCompaction(state.messages)),
      ) + PROMPT_OVERHEAD_TOKENS;
    if (tokens < compactBudget(window)) return;

    autoTried.current = last.id;
    const { controller, settle } = beginRun(runRef, setRun, "compact");
    void compactConversation(aui, "", controller.signal)
      .then((result) => {
        settle(
          result.ok
            ? null
            : { name: "compact", phase: "error", message: result.message },
        );
      })
      .catch((error) => {
        settle({
          name: "compact",
          phase: "error",
          message: errorMessage(error),
        });
      });
  }, [aui, autoCompact, isRunning, messageCount, threadId, runRef, setRun]);
}
