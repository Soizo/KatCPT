/** Per-session thread scroll memory, anchored to a message rather than a pixel
 * offset. With content-visibility the total scroll height is only estimated
 * until every message renders, so an absolute scrollTop lands in the wrong place
 * on a deep thread. Instead we remember which message sat at the viewport top
 * and how far into it the view was scrolled, then restore by scrolling that
 * message back to the same spot — independent of the heights above it, and
 * without waiting for the whole transcript to lay out. A UI-only map for this
 * window's lifetime; nothing is persisted.
 *
 * This consumer owns where a loaded session lands: the framework's own
 * scroll-to-bottom on switch/initialize is disabled via ThreadPrimitive.Viewport
 * props (scrollToBottomOnThreadSwitch / scrollToBottomOnInitialize), because its
 * scheduled rAF scroll fired after the restore settled and dragged the view back
 * to the bottom. Live-run following is unaffected (turnAnchor="top" holdFollow).
 */

import { useLayoutEffect, useRef } from "react";
import { useAuiState, useThreadViewport } from "@assistant-ui/react";

type ScrollAnchor = { messageId: string; delta: number };
const positions = new Map<string, ScrollAnchor>();

/** Frames to keep re-applying the position while the target message and the
 * layout around it settle (math, images, content-visibility). */
const RESTORE_FRAMES = 30;

const messageElements = (viewport: HTMLElement) =>
  viewport.querySelectorAll<HTMLElement>("[data-message-id]");

/** The message at the viewport top and the offset of its top relative to the
 * viewport top (negative once scrolled into it). */
const captureAnchor = (viewport: HTMLElement): ScrollAnchor | null => {
  const viewTop = viewport.getBoundingClientRect().top;
  let above: ScrollAnchor | null = null;
  for (const element of messageElements(viewport)) {
    const messageId = element.dataset.messageId;
    if (!messageId) continue;
    const rect = element.getBoundingClientRect();
    if (rect.bottom <= viewTop) {
      above = { messageId, delta: rect.top - viewTop };
      continue;
    }
    return { messageId, delta: rect.top - viewTop };
  }
  return above;
};

const findMessage = (viewport: HTMLElement, messageId: string) => {
  for (const element of messageElements(viewport)) {
    if (element.dataset.messageId === messageId) return element;
  }
  return null;
};

/** Scroll so the anchored message's top sits at the remembered delta. Returns
 * false when the message is gone (deleted / off branch). */
const applyAnchor = (viewport: HTMLElement, anchor: ScrollAnchor): boolean => {
  const element = findMessage(viewport, anchor.messageId);
  if (!element) return false;
  const target =
    viewport.scrollTop +
    (element.getBoundingClientRect().top -
      viewport.getBoundingClientRect().top) -
    anchor.delta;
  viewport.scrollTo({ top: target, behavior: "instant" });
  return true;
};

const anchorSettled = (
  viewport: HTMLElement,
  anchor: ScrollAnchor,
): boolean => {
  const element = findMessage(viewport, anchor.messageId);
  if (!element) return true;
  const delta =
    element.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
  return Math.abs(delta - anchor.delta) <= 1;
};

/** Mount inside the thread viewport. Banks the reader's anchor continuously and
 * positions each session once its history loads: the remembered anchor, or the
 * bottom on first open. A running session follows its live output. */
export const ScrollMemoryConsumer = () => {
  const sessionId = useAuiState(
    (s) => s.threadListItem.remoteId ?? s.threadListItem.id,
  );
  const isLoading = useAuiState((s) => s.thread.isLoading);
  const isRunning = useAuiState((s) => s.thread.isRunning);
  const viewport = useThreadViewport((s) => s.element.viewport);

  const restoring = useRef(false);
  const handledSession = useRef<string | null>(null);

  // Bank the reader's anchor on every settled scroll, so a switch never loses
  // it: banking only at switch time raced the clamp/programmatic scrolls that
  // fire while the old transcript unmounts. Load, run and restore scrolls are
  // not the reader's position and are not banked.
  useLayoutEffect(() => {
    if (!viewport || !sessionId || isLoading || isRunning) return undefined;
    const onScroll = () => {
      if (restoring.current) return;
      const anchor = captureAnchor(viewport);
      if (anchor) positions.set(sessionId, anchor);
    };
    viewport.addEventListener("scroll", onScroll, { passive: true });
    return () => viewport.removeEventListener("scroll", onScroll);
  }, [viewport, sessionId, isLoading, isRunning]);

  // Position the incoming session once per load, before paint, then re-apply
  // while the target renders and the layout settles. A session opened while
  // running is marked handled without positioning: it follows its live output,
  // and the run ending must not yank the reader back to a stale anchor.
  useLayoutEffect(() => {
    if (!viewport || !sessionId || isLoading) return undefined;
    if (handledSession.current === sessionId) return undefined;
    handledSession.current = sessionId;
    if (isRunning) return undefined;
    const anchor = positions.get(sessionId) ?? null;
    restoring.current = true;
    let frame = 0;
    let tries = 0;
    let lastHeight = -1;
    const apply = () => {
      if (anchor) return applyAnchor(viewport, anchor);
      // First open: land on the latest messages.
      viewport.scrollTo({ top: viewport.scrollHeight, behavior: "instant" });
      return true;
    };
    const settle = () => {
      const ok = apply();
      const height = viewport.scrollHeight;
      tries += 1;
      // The anchor wins once its message sits at the remembered delta; the
      // bottom wins once the scroll height stops growing (messages can commit
      // after isLoading flips false).
      const stable = anchor
        ? anchorSettled(viewport, anchor)
        : height === lastHeight;
      lastHeight = height;
      if ((ok && stable) || tries >= RESTORE_FRAMES) {
        restoring.current = false;
        return;
      }
      frame = requestAnimationFrame(settle);
    };
    // Apply once synchronously so the incoming session is positioned before
    // the first paint: the switch commit collapses the old transcript and the
    // browser clamps scrollTop to ~0, and deferring the first apply to rAF
    // painted that clamped-top frame (the flash-to-top). settle() then keeps
    // re-applying on rAF while the target renders and the layout settles.
    settle();
    // A reader gesture aborts the settle so it never fights the user.
    const abort = () => {
      cancelAnimationFrame(frame);
      restoring.current = false;
    };
    viewport.addEventListener("wheel", abort, { passive: true, once: true });
    viewport.addEventListener("pointerdown", abort, { once: true });
    return () => {
      abort();
      viewport.removeEventListener("wheel", abort);
      viewport.removeEventListener("pointerdown", abort);
    };
  }, [sessionId, isLoading, isRunning, viewport]);

  return null;
};
