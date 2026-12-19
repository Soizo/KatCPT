/** Detailed console diagnostics so a crash in any build can be reproduced or
 * pinpointed: every uncaught error and rejection logs its message, full stack,
 * cause chain and page context — not just a minified React code. The render
 * boundary adds the component stack, which names the looping/crashing component
 * even in a production build. */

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

/** Install once per webview: uncaught errors and unhandled rejections both
 * reach the console with full detail. */
export const installErrorLog = (): void => {
  window.addEventListener("error", (event) => {
    logDetailedError("uncaught error", event.error ?? event.message, {
      source: event.filename,
      line: event.lineno,
      column: event.colno,
    });
  });
  window.addEventListener("unhandledrejection", (event) => {
    logDetailedError("unhandled rejection", event.reason);
  });
};
