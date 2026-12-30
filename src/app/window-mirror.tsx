/** Real-time cross-window mirror. Every chat webview is a separate JS context,
 * so windows viewing the same session share message repositories: the window
 * running a turn (or last editing it) publishes throttled snapshots and tail
 * deltas; idle windows merge and import them in place. Composer drafts and
 * scroll offsets stay local to each window.
 *
 * Two assistant-ui behaviors shape the guards below:
 * 1. `thread.import` replaces every message object and clears
 *    LocalThreadRuntimeCore's in-flight roundtrip bookkeeping. Calling it on a
 *    thread running locally detaches the live run loop: later tokens are
 *    dropped and the finished reply is never persisted.
 * 2. `thread.isRunning` falls back to the last message's `running` status when
 *    there is no local run, so an imported streaming snapshot makes an idle
 *    follower's `isRunning` true too. Real local run ownership therefore comes
 *    from `thread.runStart` / `thread.runEnd`, never `thread.isRunning`. */

import { useCallback, useEffect, useRef } from "react";
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { useAui, useAuiEvent, useAuiState } from "@assistant-ui/react";
import type { ExportedMessageRepository } from "@assistant-ui/core";
import { mergeMirrorDelta } from "./mirror-repository";

const MIRROR_EVENT = "katcpt:mirror-state";
const PUBLISH_MS = 150;
/** Throttle streaming publishes so continuous tokens do not re-serialize and
 * re-import the transcript on every provider chunk. */
const STREAM_PUBLISH_MS = 1000;
/** Full snapshots let a window recover branch parents without parent links. */
const FULL_REFRESH_MS = 5000;
/** Liveness for silent runs (long tool calls emit no token snapshots). */
const HEARTBEAT_MS = 2000;
/** Without snapshots or heartbeats for this long, a remote run is gone
 * (e.g. its window was closed mid-turn). */
const REMOTE_RUN_TTL_MS = 10_000;
const REQUEST_THROTTLE_MS = 500;

const source =
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);

type MirrorPayload = {
  source: string;
  sessionId: string;
  seq: number;
  repo?: string;
  delta?: boolean;
  running?: boolean;
  heartbeat?: boolean;
  requestFull?: boolean;
};

let seq = 0;
let mirrorMounts = 0;

/** While the mirror is mounted, disk-triggered runtime reloads stand down:
 * live snapshots import in place instead of remounting the runtime. */
export const isMirrorEnabled = (): boolean => mirrorMounts > 0;

const send = (payload: Omit<MirrorPayload, "source" | "seq">) => {
  seq += 1;
  void emit(MIRROR_EVENT, {
    source,
    ...payload,
    seq,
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

  // Real local run lifecycle — unaffected by imported `status: running`.
  const localRunning = useRef(false);
  const mountedRef = useRef(true);
  const sessionTokenRef = useRef<object | null>(null);
  const publishTimer = useRef(0);
  const lastPublishAt = useRef(0);
  const wasRunning = useRef(false);
  const wasLoading = useRef(false);

  // Publisher bookkeeping — never written by the receiver.
  const lastFullIds = useRef("");
  const lastFullAt = useRef(0);
  const lastFullExportJson = useRef("");
  const lastFullExportMessages = useRef<unknown>(null);
  const lastSentFullJson = useRef("");
  const lastSentFullRunning = useRef(false);
  const lastSentDeltaJson = useRef("");

  // Receiver provenance. `lastAppliedMessages` is the exact `messages` array
  // reference installed by our last import; while local state still has that
  // reference, the change came from remote and is never echoed back.
  const lastSeq = useRef(new Map<string, number>());
  const lastAppliedMessages = useRef<unknown>(null);
  const lastAppliedSnapKey = useRef("");
  // Initial history loaded from disk on this window. Never broadcast this exact
  // array: it may lag behind a peer that already updated the session in memory.
  const loadedMessages = useRef<unknown>(null);
  const remoteRun = useRef<{ source: string; at: number } | null>(null);
  const lastFullRequestAt = useRef(0);

  const activeRemoteRun = useCallback((): boolean => {
    const current = remoteRun.current;
    if (!current) return false;
    if (Date.now() - current.at > REMOTE_RUN_TTL_MS) {
      remoteRun.current = null;
      return false;
    }
    return true;
  }, []);

  const requestFullSnapshot = useCallback(() => {
    if (!sessionId) return;
    const now = Date.now();
    if (now - lastFullRequestAt.current < REQUEST_THROTTLE_MS) return;
    lastFullRequestAt.current = now;
    send({ sessionId, requestFull: true });
  }, [sessionId]);

  const publishFull = useCallback(
    (force: boolean) => {
      try {
        const thread = aui.thread.getState();
        if (!sessionId || thread.isLoading) return;
        const running = localRunning.current;
        const json =
          thread.messages === lastFullExportMessages.current &&
          lastFullExportJson.current
            ? lastFullExportJson.current
            : JSON.stringify(aui.thread.export());
        if (
          !force &&
          json === lastSentFullJson.current &&
          running === lastSentFullRunning.current
        )
          return;
        const now = Date.now();
        lastFullExportJson.current = json;
        lastFullExportMessages.current = thread.messages;
        lastSentFullJson.current = json;
        lastSentFullRunning.current = running;
        lastSentDeltaJson.current = "";
        lastFullIds.current = thread.messages.map((m) => m.id).join(",");
        lastFullAt.current = now;
        lastPublishAt.current = now;
        send({ sessionId, repo: json, delta: false, running });
      } catch {
        // export can throw mid-teardown; skip this tick.
      }
    },
    [aui, sessionId],
  );

  // One publisher reads live state at fire time. Guards run again inside the
  // timer because mirror applies can happen while the timer is waiting.
  const publishNow = useCallback(
    (forceFull: boolean) => {
      if (!sessionId) return;
      const thread = aui.thread.getState();
      if (thread.isLoading) return;
      const running = localRunning.current;
      if (!forceFull) {
        if (!running && activeRemoteRun()) return;
        if (thread.messages === lastAppliedMessages.current) return;
        if (!running && thread.messages === loadedMessages.current) return;
      }

      const now = Date.now();
      const lastMessage = thread.messages.at(-1);
      const ids = thread.messages.map((message) => message.id).join(",");
      const streamingDelta =
        !forceFull &&
        running &&
        lastMessage !== undefined &&
        ids === lastFullIds.current &&
        now - lastFullAt.current < FULL_REFRESH_MS;
      if (streamingDelta) {
        try {
          const json = JSON.stringify({
            headId: lastMessage.id,
            messages: [
              {
                message: lastMessage,
                parentId: thread.messages.at(-2)?.id ?? null,
              },
            ],
          });
          if (json !== lastSentDeltaJson.current) {
            lastSentDeltaJson.current = json;
            lastPublishAt.current = now;
            send({ sessionId, repo: json, delta: true, running: true });
          }
        } catch {
          // serialization can throw mid-teardown; skip this tick.
        }
        return;
      }
      publishFull(forceFull);
    },
    [activeRemoteRun, aui, publishFull, sessionId],
  );

  const schedulePublish = useCallback(() => {
    if (!sessionId) return;
    if (aui.thread.getState().isLoading) {
      window.clearTimeout(publishTimer.current);
      publishTimer.current = 0;
      return;
    }
    const running = localRunning.current;
    if (running && publishTimer.current) return;
    window.clearTimeout(publishTimer.current);
    const delay = running
      ? wasRunning.current
        ? Math.max(
            PUBLISH_MS,
            STREAM_PUBLISH_MS - (Date.now() - lastPublishAt.current),
          )
        : PUBLISH_MS
      : PUBLISH_MS;
    wasRunning.current = running;
    publishTimer.current = window.setTimeout(() => {
      publishTimer.current = 0;
      publishNow(false);
    }, delay);
  }, [aui, publishNow, sessionId]);

  useAuiEvent("thread.runStart", () => {
    localRunning.current = true;
    lastFullIds.current = "";
    schedulePublish();
  });

  useAuiEvent("thread.runEnd", () => {
    localRunning.current = false;
    wasRunning.current = false;
    window.clearTimeout(publishTimer.current);
    publishTimer.current = 0;
    lastFullIds.current = "";
    // After runEnd settles _activeRun, publish the final settled snapshot.
    const token = sessionTokenRef.current;
    queueMicrotask(() => {
      if (
        mountedRef.current &&
        sessionTokenRef.current === token &&
        !localRunning.current
      )
        publishNow(false);
    });
  });

  useEffect(() => {
    mountedRef.current = true;
    mirrorMounts += 1;
    return () => {
      mountedRef.current = false;
      mirrorMounts = Math.max(0, mirrorMounts - 1);
      window.clearTimeout(publishTimer.current);
    };
  }, []);

  // Reset per-session caches only when the displayed session changes, never on
  // isLoading flips (remoteRun learned during history load must survive them).
  useEffect(() => {
    sessionTokenRef.current = {};
    window.clearTimeout(publishTimer.current);
    publishTimer.current = 0;
    localRunning.current = false;
    lastPublishAt.current = 0;
    wasRunning.current = false;
    wasLoading.current = aui.thread.getState().isLoading;
    lastFullIds.current = "";
    lastFullAt.current = 0;
    lastFullExportJson.current = "";
    lastFullExportMessages.current = null;
    lastSentFullJson.current = "";
    lastSentFullRunning.current = false;
    lastSentDeltaJson.current = "";
    lastAppliedMessages.current = null;
    lastAppliedSnapKey.current = "";
    loadedMessages.current = null;
    remoteRun.current = null;
    lastFullRequestAt.current = 0;
    lastSeq.current.clear();

    if (!sessionId || aui.thread.getState().isLoading) return;
    loadedMessages.current = aui.thread.getState().messages;
    requestFullSnapshot();
  }, [aui, requestFullSnapshot, sessionId]);

  // When local history loading finishes, never push that disk snapshot out;
  // pull fresh state from any peer that already has this session in memory.
  useEffect(() => {
    const was = wasLoading.current;
    wasLoading.current = isLoading;
    if (!isLoading && was) {
      window.clearTimeout(publishTimer.current);
      publishTimer.current = 0;
      loadedMessages.current = aui.thread.getState().messages;
      if (!localRunning.current) requestFullSnapshot();
    }
  }, [aui, isLoading, requestFullSnapshot]);

  // Every local message change schedules a publish; the timer's guards drop
  // remote-imported and initial-load arrays without echoing them.
  useEffect(() => {
    schedulePublish();
  }, [messages, isLoading, schedulePublish]);

  // Liveness heartbeat during silent stretches of a local run, and expiry of a
  // remote run whose window disappeared without sending running: false.
  useEffect(() => {
    if (!sessionId) return undefined;
    const timer = window.setInterval(() => {
      if (localRunning.current) {
        send({ sessionId, running: true, heartbeat: true });
      } else {
        activeRemoteRun();
      }
    }, HEARTBEAT_MS);
    return () => window.clearInterval(timer);
  }, [activeRemoteRun, aui, sessionId]);

  // Apply remote snapshots for the displayed session.
  useEffect(() => {
    if (!sessionId) return undefined;
    let disposed = false;
    let unlisten: UnlistenFn = () => {};
    void listen<MirrorPayload>(MIRROR_EVENT, (event) => {
      const snap = event.payload;
      if (disposed || !snap || snap.source === source) return;
      if (snap.sessionId !== sessionId) return;

      if (snap.requestFull) {
        const thread = aui.thread.getState();
        if (thread.isLoading) return;
        if (!localRunning.current && activeRemoteRun()) return;
        publishNow(true);
        return;
      }

      const seen = lastSeq.current.get(snap.source) ?? 0;
      if (snap.seq <= seen) return;
      lastSeq.current.set(snap.source, snap.seq);

      if (snap.running === true) {
        remoteRun.current = { source: snap.source, at: Date.now() };
      } else if (snap.running === false) {
        if (remoteRun.current?.source === snap.source) remoteRun.current = null;
      }

      if (snap.heartbeat || typeof snap.repo !== "string") return;

      // Never import over our own active run or in-flight disk history load:
      // import replaces repository objects and detaches a running LocalRuntime.
      const thread = aui.thread.getState();
      if (thread.isLoading || localRunning.current) return;

      // While following another window's active run, ignore idle windows'
      // competing snapshots; the runner owns the live transcript.
      if (
        activeRemoteRun() &&
        remoteRun.current &&
        remoteRun.current.source !== snap.source
      )
        return;

      const delta = snap.delta === true;
      const snapKey = `${delta ? "d" : "f"}:${snap.repo}`;
      if (
        thread.messages === lastAppliedMessages.current &&
        snapKey === lastAppliedSnapKey.current
      )
        return;

      try {
        const incoming = revive(
          JSON.parse(snap.repo) as ExportedMessageRepository,
        );
        // thread.import validates against an empty repository, so merge a
        // tail delta into our full repository first. If we missed its base,
        // ask for a full snapshot instead of dropping deltas indefinitely.
        const repo = delta
          ? mergeMirrorDelta(aui.thread.export(), incoming)
          : incoming;
        if (!repo) {
          requestFullSnapshot();
          return;
        }
        aui.thread.import(repo);
      } catch {
        // import validates and rolls back on a bad snapshot; ignore it.
        return;
      }

      lastAppliedMessages.current = aui.thread.getState().messages;
      lastAppliedSnapKey.current = snapKey;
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
  }, [activeRemoteRun, aui, publishNow, requestFullSnapshot, sessionId]);

  return null;
};
