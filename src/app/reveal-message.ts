/** One-shot "reveal this message" intent shared by session search and the
 * in-session find bar. The consumer waits for the requested session, switches
 * branches when the message is off the active path, scrolls the message to the
 * top of the thread viewport and flashes a quiet highlight. */

import { useEffect, useState, useSyncExternalStore } from "react";
import { useAui, useAuiState, useThreadViewport } from "@assistant-ui/react";
import {
  applyFindHighlights,
  applyQuoteHighlight,
  rangesForText,
} from "./find-highlight";

export type RevealIntent = {
  sessionId: string;
  messageId: string;
  /** When set (sidebar search), mark the query in the revealed message too. */
  query?: string;
  /** When set (quote source jump), scroll to and mark only the quoted text. */
  quoteText?: string;
};

const REVEAL_TIMEOUT_MS = 3000;
const HIGHLIGHT_MS = 1500;
const QUOTE_SCROLL_MARGIN_PX = 72;

let pending: RevealIntent | null = null;
const listeners = new Set<() => void>();

const emit = () => {
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const getSnapshot = () => pending;
const getServerSnapshot = () => null;

export const requestReveal = (
  sessionId: string,
  messageId: string,
  query?: string,
) => {
  pending = { sessionId, messageId, ...(query ? { query } : {}) };
  emit();
};

export const requestRevealQuote = (
  sessionId: string,
  messageId: string,
  quoteText: string,
) => {
  pending = { sessionId, messageId, quoteText };
  emit();
};

export const consumeReveal = (): RevealIntent | null => {
  const intent = pending;
  pending = null;
  if (intent) emit();
  return intent;
};

const highlightTimers = new WeakMap<HTMLElement, number>();

const highlight = (element: HTMLElement) => {
  const previous = highlightTimers.get(element);
  if (previous !== undefined) window.clearTimeout(previous);
  element.removeAttribute("data-reveal-highlight");
  // Restart the CSS animation when the same message is revealed again.
  void element.offsetWidth;
  element.setAttribute("data-reveal-highlight", "");
  const timer = window.setTimeout(() => {
    highlightTimers.delete(element);
    element.removeAttribute("data-reveal-highlight");
  }, HIGHLIGHT_MS);
  highlightTimers.set(element, timer);
};

const findMessageElement = (viewport: HTMLElement, messageId: string) => {
  for (const element of viewport.querySelectorAll<HTMLElement>(
    "[data-message-id]",
  )) {
    if (element.dataset["messageId"] === messageId) return element;
  }
  return null;
};

const scrollToTop = (viewport: HTMLElement, top: number) => {
  const reduceMotion =
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  viewport.scrollTo({ top, behavior: reduceMotion ? "auto" : "smooth" });
};

const scrollToElement = (viewport: HTMLElement, element: HTMLElement) => {
  // `scrollIntoView` aligns every scrollable ancestor; only this viewport
  // should move, so mirror the minimap's own offset math.
  const top =
    element.getBoundingClientRect().top -
    viewport.getBoundingClientRect().top +
    viewport.scrollTop;
  scrollToTop(viewport, top);
};

const scrollToRange = (viewport: HTMLElement, range: Range) => {
  const top =
    range.getBoundingClientRect().top -
    viewport.getBoundingClientRect().top +
    viewport.scrollTop -
    QUOTE_SCROLL_MARGIN_PX;
  scrollToTop(viewport, Math.max(0, top));
};

const startReveal = (
  aui: ReturnType<typeof useAui>,
  viewport: HTMLElement,
  messageId: string,
  query: string | undefined,
  quoteText: string | undefined,
  onSettled: () => void,
): (() => void) => {
  let frame = 0;
  let startedAt: number | null = null;
  let branchChecked = false;
  let cancelled = false;

  const stop = () => {
    cancelled = true;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };

  const settle = () => {
    stop();
    onSettled();
  };

  const tick = (now: number) => {
    frame = 0;
    if (cancelled) return;
    if (startedAt === null) startedAt = now;

    const element = findMessageElement(viewport, messageId);
    if (element) {
      if (quoteText) {
        const ranges = rangesForText(element, quoteText);
        if (ranges.length > 0) {
          stop();
          applyQuoteHighlight(ranges);
          const first = ranges[0];
          if (first) scrollToRange(viewport, first);
          onSettled();
          return;
        }
      }
      stop();
      scrollToElement(viewport, element);
      highlight(element);
      if (query) applyFindHighlights([messageId], query, messageId);
      onSettled();
      return;
    }

    if (!branchChecked) {
      let state: ReturnType<typeof aui.thread.getState> | undefined;
      try {
        state = aui.thread.getState();
      } catch {
        state = undefined;
      }
      if (state && (state.messages.length > 0 || state.isEmpty)) {
        branchChecked = true;
        const live = state.messages.some((message) => message.id === messageId);
        if (!live) {
          try {
            aui.thread
              .message({ id: messageId })
              .switchToBranch({ branchId: messageId });
          } catch {
            settle();
            return;
          }
        }
      }
    }

    if (now - startedAt >= REVEAL_TIMEOUT_MS) {
      settle();
      return;
    }
    frame = requestAnimationFrame(tick);
  };

  frame = requestAnimationFrame(tick);
  return stop;
};

/** Mount once under the chat runtime. Watches the one-shot intent and settles
 * it when the displayed session has loaded the thread. */
export const RevealMessageConsumer = () => {
  const aui = useAui();
  const sessionId = useAuiState(
    (s) => s.threadListItem.remoteId ?? s.threadListItem.id,
  );
  const isLoading = useAuiState((s) => s.thread.isLoading);
  const viewport = useThreadViewport((s) => s.element.viewport);
  const intent = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot,
  );
  const [job, setJob] = useState<{
    sessionId: string;
    messageId: string;
    query?: string;
    quoteText?: string;
    sequence: number;
  } | null>(null);

  useEffect(() => {
    if (!intent || !sessionId || intent.sessionId !== sessionId || isLoading)
      return;
    const next = consumeReveal();
    if (!next) return;
    setJob((previous) => ({
      ...next,
      sequence: (previous?.sequence ?? 0) + 1,
    }));
  }, [intent, isLoading, sessionId]);

  useEffect(() => {
    if (!job || !viewport || job.sessionId !== sessionId || isLoading) return;
    let active = true;
    const stop = startReveal(
      aui,
      viewport,
      job.messageId,
      job.query,
      job.quoteText,
      () => {
        if (!active) return;
        setJob((current) =>
          current?.sequence === job.sequence ? null : current,
        );
      },
    );
    return () => {
      active = false;
      stop();
    };
  }, [aui, isLoading, job, sessionId, viewport]);

  return null;
};
