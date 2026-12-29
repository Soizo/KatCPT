/** Detailed console diagnostics enabled by the Developer Tools preference:
 * uncaught errors and rejections log message, stack, cause chain and context.
 * ErrorBoundary still handles visible fallbacks when the toggle is off. */

import { asError, errorMessage } from "./error-message";

/** Walk an error's `cause` chain so a wrapped failure keeps its root detail. */
const causeChain = (cause: unknown): string[] => {
  const chain: string[] = [];
  let current: unknown = cause;
  for (let depth = 0; depth < 6 && current; depth += 1) {
    const error = asError(current);
    chain.push(error.stack ?? error.message);
    current = (error as { cause?: unknown }).cause;
  }
  return chain;
};

export const logDetailedError = (
  label: string,
  error: unknown,
  extra?: Record<string, unknown>,
): void => {
  const err = asError(error);
  console.error(`[katcpt] ${label}`, {
    message: errorMessage(error),
    name: err.name,
    stack: err.stack,
    causes: causeChain((err as { cause?: unknown }).cause),
    ...extra,
    url: location.href,
    userAgent: navigator.userAgent,
    at: new Date().toISOString(),
  });
};

let detailedLogging = false;
export const setDetailedErrorLogging = (enabled: boolean): void => {
  detailedLogging = enabled;
};

/** Install once per webview; detailed output is gated by Developer Tools. */
export const installErrorLog = (): void => {
  window.addEventListener("error", (event) => {
    if (!detailedLogging) return;
    logDetailedError("uncaught error", event.error ?? event.message, {
      source: event.filename,
      line: event.lineno,
      column: event.colno,
    });
  });
  window.addEventListener("unhandledrejection", (event) => {
    if (!detailedLogging) return;
    logDetailedError("unhandled rejection", event.reason);
  });
};
