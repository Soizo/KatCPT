/** Per-session thread scroll memory, anchored to a message rather than a pixel
 * offset. With content-visibility the total scroll height is only estimated
 * until every message renders, so an absolute scrollTop lands in the wrong place
 * on a deep thread. Instead we remember which message sat at the viewport top
 * and how far into it the view was scrolled, then restore by scrolling that
 * message back to the same spot — independent of the heights above it, and
 * without waiting for the whole transcript to lay out. A UI-only map for this
 * window's lifetime; nothing is persisted. */

import { useEffect, useLayoutEffect, useRef } from "react";
import { useAuiState, useThreadViewport } from "@assistant-ui/react";

type ScrollAnchor = { messageId: string; delta: number };
const positions = new Map<string, ScrollAnchor>();

/** Frames to keep re-applying the anchor while the target message and the layout
 * around it settle (math, images, content-visibility). */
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

/** Mount inside the thread viewport. Tracks the live anchor, banks it when the
 * session switches, and restores the incoming session's anchor after load. A
 * running session follows its live output rather than being restored. */
export const ScrollMemoryConsumer = () => {
  const sessionId = useAuiState(
    (s) => s.threadListItem.remoteId ?? s.threadListItem.id,
  );
  const isLoading = useAuiState((s) => s.thread.isLoading);
  const isRunning = useAuiState((s) => s.thread.isRunning);
  const viewport = useThreadViewport((s) => s.element.viewport);

  const activeSession = useRef(sessionId);
  const anchorRef = useRef<ScrollAnchor | null>(null);
  const restoring = useRef(false);

  // Track the live anchor so a switch can bank where the reader was. A restore
  // in flight is not the reader's position, so it is not recorded. Capture
  // synchronously on scroll so the latest spot is always banked before a switch.
  useEffect(() => {
    if (!viewport) return undefined;
    const onScroll = () => {
      if (!restoring.current) anchorRef.current = captureAnchor(viewport);
    };
    viewport.addEventListener("scroll", onScroll, { passive: true });
    return () => viewport.removeEventListener("scroll", onScroll);
  }, [viewport]);

  // On a switch, bank the outgoing session's anchor before the new one loads.
  useEffect(() => {
    if (activeSession.current === sessionId) return;
    if (activeSession.current && anchorRef.current)
      positions.set(activeSession.current, anchorRef.current);
    activeSession.current = sessionId;
    anchorRef.current = null;
  }, [sessionId]);

  // Restore the incoming session's anchor once its history loads. Apply before
  // paint so the first frame already shows the remembered spot, then re-apply
  // while the target message and surrounding layout settle.
  useLayoutEffect(() => {
    if (!viewport || !sessionId || isLoading || isRunning) return undefined;
    const anchor = positions.get(sessionId);
    if (!anchor) return undefined;
    restoring.current = true;
    applyAnchor(viewport, anchor);
    let frame = 0;
    let tries = 0;
    const settle = () => {
      const ok = applyAnchor(viewport, anchor);
      tries += 1;
      // Keep retrying while the target message has not rendered yet (it can
      // commit after isLoading flips false); stop once it sits at the remembered
      // delta or the frame budget runs out.
      if ((ok && anchorSettled(viewport, anchor)) || tries >= RESTORE_FRAMES) {
        restoring.current = false;
        anchorRef.current = captureAnchor(viewport);
        return;
      }
      frame = requestAnimationFrame(settle);
    };
    frame = requestAnimationFrame(settle);
    return () => {
      cancelAnimationFrame(frame);
      restoring.current = false;
    };
  }, [sessionId, isLoading, isRunning, viewport]);

  return null;
};
