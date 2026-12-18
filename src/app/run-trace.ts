/** Dev-only run diagnostics. A cancelled assistant message keeps only the
 * fact that it was cancelled, so the trace records why: a Stop, a runtime
 * detach, or another run taking over. The file sits beside the sessions and
 * never carries message text. */

import { invoke } from "@tauri-apps/api/core";
import { DEV_BUILD } from "./defaults";

export type RunAbortKind =
  | "detach"
  | "cancel"
  | "superseded"
  | "interrupt"
  | "unknown";

/** The aborts assistant-ui can raise, the queue's Run now interrupt, plus
 * anything else. A detached runtime is a window closing or a thread runtime
 * being replaced; a cancel is the Stop control or a scope reset; a bare
 * AbortError is the roundtrip starting a newer run on the same controller. */
export const abortKind = (reason: unknown): RunAbortKind => {
  if (typeof reason === "object" && reason !== null && "detach" in reason) {
    return (reason as { detach?: unknown }).detach === true
      ? "detach"
      : "cancel";
  }
  if (
    typeof reason === "object" &&
    reason !== null &&
    "interrupt" in reason &&
    (reason as { interrupt?: unknown }).interrupt === "run-now"
  )
    return "interrupt";
  if (reason instanceof Error && reason.name === "AbortError")
    return "superseded";
  if (
    typeof DOMException !== "undefined" &&
    reason instanceof DOMException &&
    reason.name === "AbortError"
  )
    return "superseded";
  return "unknown";
};

const TRACE_ENABLED = DEV_BUILD && import.meta.env.MODE !== "test";

export const traceRun = (
  event: string,
  detail: Record<string, unknown> = {},
): void => {
  if (!TRACE_ENABLED) return;
  const line = JSON.stringify({
    at: new Date().toISOString(),
    event,
    ...detail,
  });
  void invoke("append_run_trace", { line }).catch(() => {});
};
