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

/** Pure mid-stream transport drops that never carried an HTTP response.
 * Socket/connection resets and drops, plus Tauri's native send failure. */
const TRANSPORT_DROP =
  /socket (?:reset|closed|hang up)|connection (?:reset|closed)|broken pipe|fetch failed|ECONNRESET|EPIPE|network request failed|network connection (?:was )?(?:lost|closed|reset)|(?:request )?network failure|error sending request/i;

/** HTTP status evidence in a message: never a pure transport drop. */
const HTTP_STATUS_IN_MESSAGE =
  /\bHTTP(?:\/\d(?:\.\d)?)?\s+\d{3}\b|\bstatus(?:\s+code)?\s*[:=]?\s*\d{3}\b|\b(?:408|429|5\d\d)\b/i;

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

/** A mid-stream connection drop with no HTTP status behind it. HTTP 408/429/
 * 5xx belong to the AI SDK's HTTP retry owner (`maxRetries`), never a run-layer
 * resume, so numeric status fields and status codes in messages exclude it. */
export const isTransportDropError = (error: unknown): boolean => {
  if (isContentFilterError(error)) return false;
  if (error instanceof Error && error.name === "AbortError") return false;
  if (statusCodeOf(error) !== undefined) return false;
  const message = errorMessage(error);
  if (HTTP_STATUS_IN_MESSAGE.test(message)) return false;
  return TRANSPORT_DROP.test(message);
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
