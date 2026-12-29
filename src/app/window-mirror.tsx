/** Real-time cross-window mirror. Every chat webview is a separate JS context,
 * so a window viewing the same session mirrors the active one's messages and
 * run state: the leader broadcasts throttled full snapshots and streaming tail
 * deltas; followers merge and import them in place. Composer drafts and scroll
 * offsets stay local to each window. `thread.import` neither persists nor
 * cancels a run, so the mirror is a view layer over the leader's runtime.
 * Applying a remote snapshot suppresses local broadcasting briefly so the two
 * windows do not echo each other in a loop. */

import { useCallback, useEffect, useRef } from "react";
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { useAui, useAuiState } from "@assistant-ui/react";
import type { ExportedMessageRepository } from "@assistant-ui/core";
import { mergeMirrorDelta } from "./mirror-repository";

const MIRROR_EVENT = "katcpt:mirror-state";
const PUBLISH_MS = 150;
/** During a run, publishing the full repository every 150ms is pure churn: the
 * leader stringifies MBs and the follower re-imports and re-renders the whole
 * transcript on each tick, which bloated webviews to GBs. Throttle streaming
 * snapshots while still publishing the latest state throughout the run. */
const STREAM_PUBLISH_MS = 1000;
/** Periodic full snapshots let a window that joined mid-run recover the message
 * parents required by thread.import's self-containment validation. */
const FULL_REFRESH_MS = 5000;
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
  delta?: boolean;
  running: boolean;
};

let seq = 0;
let mirrorEnabled = false;

/** While the mirror is mounted, disk-triggered runtime reloads stand down:
 * live snapshots import in place instead of remounting the runtime. */
export const isMirrorEnabled = (): boolean => mirrorEnabled;

const publish = (
  sessionId: string,
  repo: string,
  delta: boolean,
  running: boolean,
) => {
  seq += 1;
  void emit(MIRROR_EVENT, {
    source,
    sessionId,
    seq,
    repo,
    delta,
    running,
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

  const applying = useRef(false);
  const lastSeq = useRef(new Map<string, number>());
  const publishTimer = useRef(0);
  const suppressTimer = useRef(0);
  // The last snapshot published or applied; identical state is never
  // re-published, so an imported snapshot cannot echo back and start a loop.
  // Compared field-by-field so `repo` is never copied into a template string.
  const lastSnapshotRepo = useRef("");
  const lastSnapshotDelta = useRef(false);
  // Reuse the last repository serialization while the message array reference
  // is unchanged (e.g. a run-state-only publish), and let followers skip it.
  const lastRepo = useRef("");
  const lastRepoMessages = useRef<unknown>(null);
  const lastRepoDelta = useRef(false);
  /** Active-branch ids at the last full snapshot. While these stay unchanged
   * during a run, only the final message needs to cross the window boundary. */
  const lastFullIds = useRef("");
  const lastFullAt = useRef(0);

  useEffect(() => {
    mirrorEnabled = true;
    return () => {
      mirrorEnabled = false;
      window.clearTimeout(publishTimer.current);
      window.clearTimeout(suppressTimer.current);
    };
  }, []);

  useEffect(() => {
    window.clearTimeout(publishTimer.current);
    publishTimer.current = 0;
    lastSnapshotRepo.current = "";
    lastSnapshotDelta.current = false;
    lastRepo.current = "";
    lastRepoMessages.current = null;
    lastRepoDelta.current = false;
    lastFullIds.current = "";
    lastFullAt.current = 0;
  }, [sessionId, isLoading]);

  // One publisher reads fresh state at fire time. Streaming is throttled (an
  // existing timer is kept) so a continuous token burst still publishes every
  // interval; settled changes are debounced. A remote apply in flight
  // suppresses it so a snapshot is never echoed back to its source.
  const schedulePublish = useCallback(() => {
    if (applying.current || !sessionId || isLoading) return;
    const running = aui.thread.getState().isRunning;
    if (running && publishTimer.current) return;
    window.clearTimeout(publishTimer.current);
    publishTimer.current = window.setTimeout(
      () => {
        publishTimer.current = 0;
        if (applying.current) return;
        try {
          const thread = aui.thread.getState();
          const ids = thread.messages.map((message) => message.id).join(",");
          const lastMessage = thread.messages.at(-1);
          const now = Date.now();
          const streamingDelta =
            thread.isRunning === true &&
            lastMessage !== undefined &&
            ids === lastFullIds.current &&
            now - lastFullAt.current < FULL_REFRESH_MS;
          let delta = streamingDelta;
          const repo = streamingDelta
            ? JSON.stringify({
                headId: lastMessage.id,
                messages: [
                  {
                    message: lastMessage,
                    parentId: thread.messages.at(-2)?.id ?? null,
                  },
                ],
              })
            : thread.messages === lastRepoMessages.current && lastRepo.current
              ? lastRepo.current
              : JSON.stringify(aui.thread.export());
          // A cached payload may be a delta from the final streaming tick.
          if (!delta && repo === lastRepo.current)
            delta = lastRepoDelta.current;
          if (!delta) {
            lastFullIds.current = ids;
            lastFullAt.current = now;
          }
          lastRepo.current = repo;
          lastRepoMessages.current = thread.messages;
          lastRepoDelta.current = delta;
          if (
            repo === lastSnapshotRepo.current &&
            delta === lastSnapshotDelta.current
          )
            return;
          lastSnapshotRepo.current = repo;
          lastSnapshotDelta.current = delta;
          publish(sessionId, repo, delta, thread.isRunning);
        } catch {
          // export can throw mid-teardown; skip this tick.
        }
      },
      running ? STREAM_PUBLISH_MS : PUBLISH_MS,
    );
  }, [aui, sessionId, isLoading]);

  // Every message or run-state change publishes, including settled compact,
  // delete and edit while no run is active. Unchanged snapshots are skipped
  // inside the timer without touching composer draft or scroll position.
  useEffect(() => {
    schedulePublish();
  }, [messages, isRunning, schedulePublish]);

  // Apply remote snapshots for the displayed session.
  useEffect(() => {
    if (!sessionId) return undefined;
    let disposed = false;
    let unlisten: UnlistenFn = () => {};
    void listen<MirrorPayload>(MIRROR_EVENT, (event) => {
      const snap = event.payload;
      if (disposed || !snap || snap.source === source) return;
      if (snap.sessionId !== sessionId || isLoading) return;
      const seen = lastSeq.current.get(snap.source) ?? 0;
      if (snap.seq <= seen) return;
      lastSeq.current.set(snap.source, snap.seq);
      const delta = snap.delta === true;
      const repoChanged =
        delta !== lastRepoDelta.current ||
        snap.repo !== lastRepo.current ||
        aui.thread.getState().messages !== lastRepoMessages.current;
      let repo: ExportedMessageRepository | undefined;
      if (repoChanged) {
        try {
          const incoming = revive(
            JSON.parse(snap.repo) as ExportedMessageRepository,
          );
          if (!delta) repo = incoming;
          else {
            // thread.import validates against an empty repository, so a lone
            // streaming message cannot be imported directly. Merge it into the
            // follower's existing self-contained repository first; unchanged
            // messages stay local instead of crossing the event bridge again.
            repo = mergeMirrorDelta(aui.thread.export(), incoming);
            if (!repo) return;
          }
        } catch {
          return;
        }
      }
      applying.current = true;
      let repositoryCurrent = !repoChanged;
      try {
        if (repo) {
          aui.thread.import(repo);
          repositoryCurrent = true;
        }
      } catch {
        // import validates and rolls back on a bad snapshot; ignore it.
      }
      if (repositoryCurrent) {
        const thread = aui.thread.getState();
        lastRepo.current = snap.repo;
        lastRepoMessages.current = thread.messages;
        lastRepoDelta.current = delta;
        if (!delta) {
          lastFullIds.current = thread.messages
            .map((message) => message.id)
            .join(",");
          lastFullAt.current = Date.now();
        }
        // Mark this state as already known so the local publisher does not echo
        // the imported snapshot back to its source.
        lastSnapshotRepo.current = snap.repo;
        lastSnapshotDelta.current = delta;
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
    };
  }, [aui, sessionId, isLoading]);

  return null;
};
