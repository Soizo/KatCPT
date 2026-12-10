/** Shared run-error classification: transport failures retry at the fetch
 * layer, content filters get one graceful continuation in the runtime, and
 * everything else is permanent and reaches the red error bar. */

import { errorMessage } from "./error-message";

/** A transport-level send failure (a stale pooled connection the server
 * closed, a reset, a brief network drop) usually succeeds on a fresh attempt. */
const TRANSIENT_TRANSPORT =
  /error sending request|connection (closed|reset|refused)|broken pipe|socket hang up|network|timed out|ECONNRESET|EPIPE|ENOTFOUND|EAI_AGAIN|fetch failed/i;

/** Retryable HTTP statuses; anything else (401, 404, …) is permanent. */
const TRANSIENT_STATUS = /\b(408|429|500|502|503|504)\b/;
const TRANSIENT_STATUS_CODES = new Set([408, 429, 500, 502, 503, 504]);

/** Provider safety systems name themselves many ways; one list covers the
 * signals seen from Alibaba, OpenAI, Azure and Google alike. */
const CONTENT_FILTER =
  /inappropriate content|content[_ ]?filter|data_inspection|content_policy|prohibited|safety|responsibleai|blocked content/i;

/** The provider's own words, without the wrapper class names the SDK adds. */
const ERROR_CLASS_PREFIX = /^[\w$.]*(?:Error|Exception):\s*/;

const statusCodeOf = (error: unknown): number | undefined => {
  if (typeof error !== "object" || error === null) return undefined;
  const { statusCode, status } = error as {
    statusCode?: unknown;
    status?: unknown;
  };
  const value = statusCode ?? status;
  return typeof value === "number" ? value : undefined;
};

/** A content filter is never transient, even when it rides a retryable
 * status: retrying the same prompt would only filter again. */
export const isContentFilterError = (error: unknown): boolean =>
  CONTENT_FILTER.test(errorMessage(error));

export const isTransientError = (error: unknown): boolean => {
  if (isContentFilterError(error)) return false;
  const status = statusCodeOf(error);
  if (status !== undefined) return TRANSIENT_STATUS_CODES.has(status);
  const message = errorMessage(error);
  return TRANSIENT_TRANSPORT.test(message) || TRANSIENT_STATUS.test(message);
};

/** The provider's core reason, verbatim, with any "AI_StreamProviderError: "
 * style class prefix stripped; the runtime carries it into the continuation. */
export const contentFilterReason = (error: unknown): string => {
  const original = errorMessage(error).trim();
  let reason = original;
  while (ERROR_CLASS_PREFIX.test(reason))
    reason = reason.replace(ERROR_CLASS_PREFIX, "");
  return reason.trim() || original;
};
