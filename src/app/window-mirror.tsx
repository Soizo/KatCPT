/** Real-time cross-window mirror. Every chat webview is a separate JS context,
 * so a window viewing the same session mirrors the active one: the leader
 * broadcasts throttled snapshots of the thread repository (including the live
 * streaming message), run state, composer draft and scroll offset; followers
 * import them in place. `thread.import` neither persists nor cancels a run, so
 * the mirror is a view layer over the leader's runtime. Applying a remote
 * snapshot suppresses local broadcasting briefly so the two windows do not
 * echo each other in a loop. */

import { useCallback, useEffect, useRef } from "react";
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { useAui, useAuiState, useThreadViewport } from "@assistant-ui/react";
import type { ExportedMessageRepository } from "@assistant-ui/core";

const MIRROR_EVENT = "katcpt:mirror-state";
const PUBLISH_MS = 150;
const SUPPRESS_MS = 200;

const source =
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);

type MirrorPayload = {
  source: string;
  sessionId: string;
  seq: number;
  repo: string;
  running: boolean;
  draft: string;
  scroll: number;
};

let seq = 0;
let mirrorEnabled = false;

/** While the mirror is mounted, the disk-reload sync stands down: live
 * snapshots replace the coalesced reload, which would remount the runtime and
 * clobber the imported state and draft. */
export const isMirrorEnabled = (): boolean => mirrorEnabled;

const publish = (
  sessionId: string,
  repo: string,
  running: boolean,
  draft: string,
  scroll: number,
) => {
  seq += 1;
  void emit(MIRROR_EVENT, {
    source,
    sessionId,
    seq,
    repo,
    running,
    draft,
    scroll,
  } satisfies MirrorPayload).catch(() => {});
};

/** JSON turns Date into a string; restore createdAt so import sees real Dates. */
const revive = (
  repo: ExportedMessageRepository,
): ExportedMessageRepository => ({
  ...repo,
  messages: repo.messages.map((item) => ({
    ...item,
    message: {
      ...item.message,
      createdAt: new Date(item.message.createdAt),
    },
  })),
});

/** Mount inside the thread viewport. Broadcasts local state and applies remote
 * snapshots for the displayed session. */
export const MirrorSync = () => {
  const aui = useAui();
  const sessionId = useAuiState(
    (s) => s.threadListItem.remoteId ?? s.threadListItem.id,
  );
  const isLoading = useAuiState((s) => s.thread.isLoading);
  const messages = useAuiState((s) => s.thread.messages);
  const isRunning = useAuiState((s) => s.thread.isRunning);
  const draft = useAuiState((s) => s.composer.text);
  const viewport = useThreadViewport((s) => s.element.viewport);

  const applying = useRef(false);
  const lastSeq = useRef(new Map<string, number>());
  const publishTimer = useRef(0);
  const suppressTimer = useRef(0);
  // The last snapshot published or applied; identical state is never
  // re-published, so an imported snapshot cannot echo back and start a loop.
  const lastSnapshot = useRef("");

  useEffect(() => {
    mirrorEnabled = true;
    return () => {
      mirrorEnabled = false;
    };
  }, []);

  // One throttled publisher reads fresh state at fire time, so streaming,
  // typing and scrolling all share it. A remote apply in flight suppresses it
  // so a snapshot is never echoed back to its source.
  const schedulePublish = useCallback(() => {
    if (applying.current || !sessionId || isLoading) return;
    window.clearTimeout(publishTimer.current);
    publishTimer.current = window.setTimeout(() => {
      if (applying.current) return;
      try {
        const repo = JSON.stringify(aui.thread.export());
        const running = aui.thread.getState().isRunning;
        const draft = aui.composer.getState().text;
        // Read the live offset, not a cached scroll-event value: a run-state or
        // draft change can fire this before any scroll event (fresh window) or
        // right after a session switch, and a stale/zero cached scroll would
        // yank the other window to the top when it applies the snapshot.
        const scroll = viewport ? viewport.scrollTop : 0;
        const signature = `${repo}|${draft}|${scroll}`;
        if (signature === lastSnapshot.current) return;
        lastSnapshot.current = signature;
        publish(sessionId, repo, running, draft, scroll);
      } catch {
        // export can throw mid-teardown; skip this tick.
      }
    }, PUBLISH_MS);
  }, [aui, sessionId, isLoading, viewport]);

  // Scroll feeds the same publisher.
  useEffect(() => {
    if (!viewport) return undefined;
    const onScroll = () => schedulePublish();
    viewport.addEventListener("scroll", onScroll, { passive: true });
    return () => viewport.removeEventListener("scroll", onScroll);
  }, [viewport, schedulePublish]);

  // Message / draft / run-state changes feed the publisher, but only for live
  // activity: a running stream, typing, or a run starting/stopping. Passively
  // opening a settled session needs no mirror — every window reads it from disk
  // — so the heavy full-repository serialization is skipped on a plain switch.
  const prevRunning = useRef(isRunning);
  useEffect(() => {
    const runningChanged = prevRunning.current !== isRunning;
    prevRunning.current = isRunning;
    if (isRunning || draft !== "" || runningChanged) schedulePublish();
    return () => window.clearTimeout(publishTimer.current);
  }, [messages, isRunning, draft, schedulePublish]);

  // Apply remote snapshots for the displayed session.
  useEffect(() => {
    if (!sessionId) return undefined;
    let disposed = false;
    let unlisten: UnlistenFn = () => {};
    let scrollFrame = 0;
    void listen<MirrorPayload>(MIRROR_EVENT, (event) => {
      const snap = event.payload;
      if (disposed || !snap || snap.source === source) return;
      if (snap.sessionId !== sessionId || isLoading) return;
      const seen = lastSeq.current.get(snap.source) ?? 0;
      if (snap.seq <= seen) return;
      lastSeq.current.set(snap.source, snap.seq);
      let repo: ExportedMessageRepository;
      try {
        repo = revive(JSON.parse(snap.repo) as ExportedMessageRepository);
      } catch {
        return;
      }
      applying.current = true;
      // Mark this state as already known so the local publisher does not echo
      // the imported snapshot back to its source.
      lastSnapshot.current = `${snap.repo}|${snap.draft}|${snap.scroll}`;
      try {
        aui.thread.import(repo);
        if (aui.composer.getState().text !== snap.draft)
          aui.composer.setText(snap.draft);
      } catch {
        // import validates and rolls back on a bad snapshot; ignore it.
      }
      // Set scroll after the imported messages lay out.
      if (viewport) {
        cancelAnimationFrame(scrollFrame);
        let tries = 0;
        const applyScroll = () => {
          viewport.scrollTop = snap.scroll;
          if (Math.abs(viewport.scrollTop - snap.scroll) > 1 && tries < 10) {
            tries += 1;
            scrollFrame = requestAnimationFrame(applyScroll);
          }
        };
        scrollFrame = requestAnimationFrame(applyScroll);
      }
      // One suppression timer; a newer apply resets it so rapid snapshots never
      // leave a stale timer clearing the flag mid-apply.
      window.clearTimeout(suppressTimer.current);
      suppressTimer.current = window.setTimeout(() => {
        applying.current = false;
      }, SUPPRESS_MS);
    })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten();
      cancelAnimationFrame(scrollFrame);
    };
  }, [aui, sessionId, isLoading, viewport]);

  return null;
};
