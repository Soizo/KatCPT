/** Per-session thread scroll memory: leaving a session remembers where the
 * reader was, and returning restores it once the transcript has loaded, instead
 * of snapping to the bottom. A UI-only offset map for this window's lifetime,
 * like the composer caret map; nothing is persisted. */

import { useEffect, useRef } from "react";
import { useAuiState, useThreadViewport } from "@assistant-ui/react";
import { isMirrorEnabled } from "./window-mirror";

const positions = new Map<string, number>();

/** How many frames to keep re-applying a restored offset while the transcript
 * settles its own layout and the framework's scroll-to-bottom. */
const RESTORE_FRAMES = 12;

export const rememberScrollPosition = (sessionId: string, top: number) => {
  positions.set(sessionId, top);
};

export const recallScrollPosition = (sessionId: string): number | undefined =>
  positions.get(sessionId);

/** Mount inside the thread viewport (it needs the viewport context). Tracks the
 * live scroll offset, saves it when the session switches, and restores the
 * incoming session's saved offset after its history loads. A running session is
 * left to follow its live output rather than restored. */
export const ScrollMemoryConsumer = () => {
  const sessionId = useAuiState(
    (s) => s.threadListItem.remoteId ?? s.threadListItem.id,
  );
  const isLoading = useAuiState((s) => s.thread.isLoading);
  const isRunning = useAuiState((s) => s.thread.isRunning);
  const viewport = useThreadViewport((s) => s.element.viewport);

  const activeSession = useRef(sessionId);
  const lastTop = useRef(0);
  const restoring = useRef(false);

  // Track the current offset so a switch can save where the reader was. A
  // restore in flight is not the reader's position, so it is not recorded.
  useEffect(() => {
    if (!viewport) return undefined;
    const onScroll = () => {
      if (!restoring.current) lastTop.current = viewport.scrollTop;
    };
    viewport.addEventListener("scroll", onScroll, { passive: true });
    return () => viewport.removeEventListener("scroll", onScroll);
  }, [viewport]);

  // On a switch, bank the outgoing session's offset before the new one loads.
  useEffect(() => {
    if (activeSession.current === sessionId) return;
    if (activeSession.current)
      rememberScrollPosition(activeSession.current, lastTop.current);
    activeSession.current = sessionId;
    lastTop.current = 0;
  }, [sessionId]);

  // Restore the incoming session's offset once its history has loaded. Re-apply
  // for a few frames so the framework's own scroll-to-bottom and late layout
  // (content-visibility, images) do not win over the remembered position.
  useEffect(() => {
    if (!viewport || !sessionId || isLoading || isRunning) return undefined;
    // The live mirror drives scroll across windows; don't fight it with the
    // per-session remembered offset.
    if (isMirrorEnabled()) return undefined;
    const saved = recallScrollPosition(sessionId);
    if (saved === undefined) return undefined;
    restoring.current = true;
    let frame = 0;
    let tries = 0;
    const apply = () => {
      viewport.scrollTop = saved;
      lastTop.current = viewport.scrollTop;
      tries += 1;
      if (Math.abs(viewport.scrollTop - saved) > 1 && tries < RESTORE_FRAMES) {
        frame = requestAnimationFrame(apply);
      } else {
        restoring.current = false;
      }
    };
    frame = requestAnimationFrame(apply);
    return () => {
      cancelAnimationFrame(frame);
      restoring.current = false;
    };
  }, [sessionId, isLoading, isRunning, viewport]);

  return null;
};
