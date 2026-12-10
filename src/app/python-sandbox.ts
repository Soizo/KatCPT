/** Main-thread client for the Python worker.
 *
 * One worker per window keeps the Pyodide runtime warm; calls run one at a
 * time. A run copies the session workspace in, executes, writes the changed
 * files back through Tauri, and returns text plus file metadata for the tool
 * card. A run that outlives its timeout terminates the worker, which starts
 * fresh (and reloads Pyodide) on the next call. */

import { errorMessage } from "./error-message";
import {
  decodeBase64,
  mimeFor,
  readWorkspaceSnapshot,
  removeWorkspaceFiles,
  writeWorkspaceFiles,
  type WorkspaceFile,
} from "./workspace";

export type PythonResult = {
  stdout: string;
  stderr: string;
  result?: string;
  error?: string;
  files: WorkspaceFile[];
  deleted: string[];
  skipped: string[];
  durationMs: number;
};

type RemoteFile = { path: string; data: Uint8Array };

type RemoteResult = {
  stdout: string;
  stderr: string;
  result?: string;
  error?: string;
  files: RemoteFile[];
  deleted: string[];
  skipped: string[];
  durationMs: number;
};

type ActiveRun = {
  id: string;
  resolve: (result: RemoteResult) => void;
  reject: (error: unknown) => void;
  onAbort: () => void;
  signal?: AbortSignal;
};

const LOAD_TIMEOUT = 120_000;
const RUN_TIMEOUT = 30_000;

let worker: Worker | null = null;
let booted = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let active: ActiveRun | null = null;
let queue: Promise<unknown> = Promise.resolve();
let sequence = 0;

const clearTimer = () => {
  if (timer !== undefined) {
    clearTimeout(timer);
    timer = undefined;
  }
};

const stop = () => {
  clearTimer();
  worker?.terminate();
  worker = null;
  booted = false;
};

const arm = (timeout: number) => {
  clearTimer();
  timer = setTimeout(() => {
    const run = active;
    if (!run) return;
    const wasBooted = booted;
    active = null;
    stop();
    run.signal?.removeEventListener("abort", run.onAbort);
    run.reject(
      new Error(
        wasBooted
          ? `Python stopped after ${RUN_TIMEOUT / 1000} seconds; the runtime restarts on the next run.`
          : "Python took too long to start; the runtime restarts on the next run.",
      ),
    );
  }, timeout);
};

const settle = (run: ActiveRun, result: RemoteResult) => {
  clearTimer();
  active = null;
  run.signal?.removeEventListener("abort", run.onAbort);
  run.resolve(result);
};

const fail = (run: ActiveRun, error: unknown) => {
  clearTimer();
  active = null;
  run.signal?.removeEventListener("abort", run.onAbort);
  run.reject(error);
};

const spawn = (): Worker => {
  const instance = new Worker(new URL("./python-worker.ts", import.meta.url), {
    type: "module",
  });

  instance.onmessage = (event: MessageEvent) => {
    const data = event.data as
      { type: "booted" } | { type: "done"; id: string; result: RemoteResult };
    if (data?.type === "booted") {
      booted = true;
      if (active) arm(RUN_TIMEOUT);
      return;
    }
    if (data?.type !== "done" || !active || data.id !== active.id) return;
    const run = active;
    settle(run, data.result);
  };

  instance.onerror = (event) => {
    event.preventDefault();
    const run = active;
    stop();
    if (run)
      fail(run, new Error(event.message || "The Python runtime crashed."));
  };

  instance.onmessageerror = () => {
    const run = active;
    stop();
    if (run) {
      fail(run, new Error("The Python runtime returned an unreadable result."));
    }
  };

  return instance;
};

const send = (
  code: string,
  files: { path: string; data: Uint8Array }[],
  signal?: AbortSignal,
): Promise<RemoteResult> => {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Python run aborted", "AbortError"));
  }
  worker ??= spawn();
  const id = `run-${Date.now().toString(36)}-${(sequence += 1)}`;
  return new Promise<RemoteResult>((resolve, reject) => {
    const onAbort = () => {
      const run = active;
      if (!run || run.id !== id) return;
      stop();
      fail(run, new DOMException("Python run aborted", "AbortError"));
    };
    active = { id, resolve, reject, onAbort, signal };
    signal?.addEventListener("abort", onAbort, { once: true });
    arm(booted ? RUN_TIMEOUT : LOAD_TIMEOUT);
    worker?.postMessage({ type: "run", id, code, files });
  });
};

const runOnce = async ({
  agent,
  session,
  code,
  signal,
}: {
  agent: string;
  session: string;
  code: string;
  signal?: AbortSignal;
}): Promise<PythonResult> => {
  if (signal?.aborted) {
    throw new DOMException("Python run aborted", "AbortError");
  }
  const snapshot = await readWorkspaceSnapshot(agent, session);
  const files = snapshot.files.map((file) => ({
    path: file.path,
    data: decodeBase64(file.data),
  }));
  const remote = await send(code, files, signal);

  let writeError: string | undefined;
  try {
    await writeWorkspaceFiles(agent, session, remote.files);
    await removeWorkspaceFiles(agent, session, remote.deleted);
  } catch (cause) {
    writeError = errorMessage(cause);
  }

  const skipped = [...snapshot.skipped, ...remote.skipped];
  return {
    stdout: remote.stdout,
    stderr: remote.stderr,
    ...(remote.result !== undefined ? { result: remote.result } : {}),
    ...(remote.error !== undefined ? { error: remote.error } : {}),
    ...(writeError !== undefined
      ? {
          error: [remote.error, `Could not save workspace files: ${writeError}`]
            .filter(Boolean)
            .join("\n"),
        }
      : {}),
    files: remote.files.map((file) => ({
      path: file.path,
      mime: mimeFor(file.path),
      bytes: file.data.byteLength,
    })),
    deleted: remote.deleted,
    skipped,
    durationMs: remote.durationMs,
  };
};

/** Serialize runs: one interpreter, one workspace snapshot at a time. */
export const runPython = (input: {
  agent: string;
  session: string;
  code: string;
  signal?: AbortSignal;
}): Promise<PythonResult> => {
  const next = queue.then(() => runOnce(input));
  queue = next.catch(() => {});
  return next;
};
