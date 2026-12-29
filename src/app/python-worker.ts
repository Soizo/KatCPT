/** The Python sandbox worker.
 *
 * Pyodide runs CPython compiled to WebAssembly inside this worker, so the
 * interpreter has no DOM, no host file system and no network of its own. The
 * conversation workspace is copied into an in-memory `/workspace` for the
 * duration of a run and the changes are sent back; the main window writes them
 * through Tauri. Imports that would reach the JavaScript runtime (or the
 * network) are refused by a Python meta-path finder, and the worker's fetch
 * globals are removed while user code runs as a second line of defence. */

import { loadPyodide, type PyodideInterface } from "pyodide";
import { errorMessage } from "./error-message";

type MountedFile = { path: string; data: Uint8Array };

type RunRequest = {
  type: "run";
  id: string;
  code: string;
  files: MountedFile[];
};

type RunResult = {
  stdout: string;
  stderr: string;
  result?: string;
  error?: string;
  files: { path: string; data: Uint8Array }[];
  deleted: string[];
  skipped: string[];
  durationMs: number;
  /** Interpreter setup failed; the client should replace this worker. */
  fatal?: boolean;
};

type DoneMessage =
  { type: "booted" } | { type: "done"; id: string; result: RunResult };

const MAX_OUTPUT = 40_000;
const MAX_FILE = 8 * 1024 * 1024;
const MAX_CHANGES = 24 * 1024 * 1024;
const IGNORED_ROOTS = new Set([".git", "__pycache__", ".mplconfig"]);
const IGNORED_PREFIXES = [".katcpt/mpl/"];

const BOOTSTRAP = String.raw`
import os
import sys

os.environ["MPLBACKEND"] = "Agg"
os.environ["MPLCONFIGDIR"] = "/tmp/katcpt-mpl"

BLOCKED = {
    "js", "pyodide_js", "pyodide", "micropip", "pyodide_http",
    "webbrowser", "requests", "pip", "ensurepip", "venv",
}

class _KatCPTBlocker:
    def find_spec(self, fullname, path=None, target=None):
        root = fullname.split(".")[0]
        if root in BLOCKED:
            raise ImportError(
                '"' + root + '" is not available in the Python sandbox'
            )
        return None

_blocker = _KatCPTBlocker()

def _katcpt_guard(on):
    if on:
        if _blocker not in sys.meta_path:
            sys.meta_path.insert(0, _blocker)
        for name in list(sys.modules):
            if name.split(".")[0] in BLOCKED:
                sys.modules.pop(name, None)
    elif _blocker in sys.meta_path:
        sys.meta_path.remove(_blocker)

def _katcpt_save_plots(run_id, directory):
    if "matplotlib.pyplot" not in sys.modules:
        return []
    import warnings
    import matplotlib
    import matplotlib.pyplot as plt
    os.makedirs(directory, exist_ok=True)
    paths = []
    for index, number in enumerate(plt.get_fignums(), 1):
        figure = plt.figure(number)
        path = os.path.join(directory, run_id + "-" + str(index) + ".png")
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", matplotlib.MatplotlibDeprecationWarning)
            figure.savefig(path, dpi=144, bbox_inches="tight")
        plt.close(figure)
        paths.append(path)
    return paths
`;

let pyodide: PyodideInterface | null = null;
let booting: Promise<PyodideInterface> | null = null;
let stdout: string[] = [];
let stderr: string[] = [];
let outDecoder = new TextDecoder();
let errDecoder = new TextDecoder();

const realFetch = globalThis.fetch;
const realWebSocket = (globalThis as { WebSocket?: unknown }).WebSocket;
const realEventSource = (globalThis as { EventSource?: unknown }).EventSource;

const post = (message: DoneMessage) => self.postMessage(message);

const append = (target: string[], chunk: string) => {
  const size = target.reduce((total, item) => total + item.length, 0);
  if (size < MAX_OUTPUT) target.push(chunk.slice(0, MAX_OUTPUT - size));
};

const flushStreams = () => {
  append(stdout, outDecoder.decode());
  append(stderr, errDecoder.decode());
  outDecoder = new TextDecoder();
  errDecoder = new TextDecoder();
};

/** Writes a Python callback that prints into the captured buffers. */
const boot = async (): Promise<PyodideInterface> => {
  const instance = await loadPyodide({
    indexURL: new URL("/pyodide/", self.location.href).href,
    stdin: () => null,
    // `js` is blocked in Python; this is a second boundary for the module's
    // remaining surface, so the worker's globals never become a Python API.
    jsglobals: Object.freeze({
      console: {
        log: (...values: unknown[]) => append(stdout, values.join(" ") + "\n"),
        warn: (...values: unknown[]) => append(stderr, values.join(" ") + "\n"),
        error: (...values: unknown[]) =>
          append(stderr, values.join(" ") + "\n"),
      },
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    }),
  });
  instance.setStdout({
    write: (buffer) => {
      append(stdout, outDecoder.decode(buffer, { stream: true }));
      return buffer.length;
    },
  });
  instance.setStderr({
    write: (buffer) => {
      append(stderr, errDecoder.decode(buffer, { stream: true }));
      return buffer.length;
    },
  });
  instance.runPython(BOOTSTRAP);
  instance.runPython("import os\n_KATCPT_ENV_BASE = dict(os.environ)");
  post({ type: "booted" });
  return instance;
};

const ensure = (): Promise<PyodideInterface> => {
  if (pyodide) return Promise.resolve(pyodide);
  booting ??= boot().then(
    (instance) => {
      pyodide = instance;
      return instance;
    },
    (cause: unknown) => {
      booting = null;
      pyodide = null;
      throw cause;
    },
  );
  return booting;
};

const ignored = (path: string): boolean => {
  const root = path.split("/")[0] ?? "";
  if (IGNORED_ROOTS.has(root)) return true;
  return IGNORED_PREFIXES.some((prefix) => path.startsWith(prefix));
};

const dirname = (path: string): string => {
  const at = path.lastIndexOf("/");
  return at <= 0 ? "/" : path.slice(0, at);
};

const resetWorkspace = (instance: PyodideInterface) => {
  const FS = instance.FS;
  const remove = (path: string) => {
    let names: string[] = [];
    try {
      names = FS.readdir(path);
    } catch {
      return;
    }
    for (const name of names) {
      if (name === "." || name === "..") continue;
      const child = `${path}/${name}`;
      if (FS.isDir(FS.stat(child).mode)) remove(child);
      else FS.unlink(child);
    }
    try {
      FS.rmdir(path);
    } catch {
      // A file was already unlinked; nothing left to remove.
    }
  };
  remove("/workspace");
  FS.mkdirTree("/workspace");
};

const mount = (instance: PyodideInterface, files: MountedFile[]) => {
  const FS = instance.FS;
  for (const file of files) {
    if (!file.path || file.path.startsWith("/") || file.path.includes("..")) {
      continue;
    }
    const path = `/workspace/${file.path}`;
    FS.mkdirTree(dirname(path));
    FS.writeFile(path, file.data);
  }
};

const hash = (bytes: Uint8Array): string => {
  let value = 0x811c9dc5;
  for (const byte of bytes) {
    value ^= byte;
    value = Math.imul(value, 0x01000193);
  }
  return `${bytes.byteLength}:${value >>> 0}`;
};

const tree = (instance: PyodideInterface): Map<string, Uint8Array> => {
  const FS = instance.FS;
  const files = new Map<string, Uint8Array>();
  const walk = (absolute: string, relative: string) => {
    let names: string[] = [];
    try {
      names = FS.readdir(absolute);
    } catch {
      return;
    }
    for (const name of names) {
      if (name === "." || name === "..") continue;
      const child = `${absolute}/${name}`;
      const path = relative ? `${relative}/${name}` : name;
      if (ignored(path)) continue;
      const stat = FS.stat(child);
      if (FS.isDir(stat.mode)) walk(child, path);
      else if (FS.isFile(stat.mode)) files.set(path, FS.readFile(child));
    }
  };
  walk("/workspace", "");
  return files;
};

/** Drop modules and environment mutations originating in user workspace code. */
const resetUserRuntime = (instance: PyodideInterface) => {
  instance.runPython(`
import os
for _name, _module in list(sys.modules.items()):
    _paths = []
    _file = getattr(_module, "__file__", None)
    if isinstance(_file, str):
        _paths.append(_file)
    for _path in (getattr(_module, "__path__", None) or []):
        _paths.append(str(_path))
    if any(_p == "/workspace" or _p.startswith("/workspace/") for _p in _paths):
        sys.modules.pop(_name, None)
for _key in list(os.environ):
    if _key not in _KATCPT_ENV_BASE:
        os.environ.pop(_key, None)
os.environ.update(_KATCPT_ENV_BASE)
sys.path[:] = ["/workspace"] + [p for p in sys.path if p != "/workspace"]
`);
};

const restoreNetwork = () => {
  (globalThis as { fetch?: unknown }).fetch = realFetch;
  (globalThis as { WebSocket?: unknown }).WebSocket = realWebSocket;
  (globalThis as { EventSource?: unknown }).EventSource = realEventSource;
};

const cutNetwork = () => {
  (globalThis as { fetch?: unknown }).fetch = undefined;
  (globalThis as { WebSocket?: unknown }).WebSocket = undefined;
  (globalThis as { EventSource?: unknown }).EventSource = undefined;
};

const display = (value: unknown): string | undefined => {
  if (value === undefined || value === null) return undefined;
  const proxy = value as { destroy?: () => void };
  try {
    return String(value).slice(0, MAX_OUTPUT);
  } finally {
    proxy.destroy?.();
  }
};

const run = async (request: RunRequest): Promise<RunResult> => {
  const started = performance.now();
  const instance = await ensure();
  stdout = [];
  stderr = [];
  outDecoder = new TextDecoder();
  errDecoder = new TextDecoder();

  instance.FS.chdir("/");
  resetUserRuntime(instance);
  resetWorkspace(instance);
  mount(instance, request.files);
  const before = new Map(
    [...tree(instance)].map(([path, bytes]) => [path, hash(bytes)]),
  );

  const FS = instance.FS;
  FS.chdir("/workspace");
  instance.runPython(`sys.argv = ["<python>"]`);

  let error: string | undefined;
  let result: string | undefined;

  // Package loading needs the network globals; user code does not. The guard
  // is off only while Pyodide installs the wheels the code mentions.
  instance.runPython(`_katcpt_guard(False)`);
  try {
    await instance.loadPackagesFromImports(request.code, {
      messageCallback: () => {},
      errorCallback: (message) => append(stderr, message + "\n"),
    });
  } catch (cause) {
    append(stderr, `Package loading failed: ${errorMessage(cause)}\n`);
  }
  cutNetwork();
  instance.runPython(`_katcpt_guard(True)`);

  const globals = instance.globals.get("dict")();
  globals.set("__name__", "__main__");
  globals.set("__file__", "<python>");
  try {
    const value = instance.runPython(request.code, {
      globals,
      filename: "<python>",
    });
    result = display(value);
  } catch (cause) {
    error = errorMessage(cause).slice(0, MAX_OUTPUT);
  } finally {
    restoreNetwork();
    globals.destroy?.();
  }

  try {
    instance.runPython(
      `_katcpt_save_plots(${JSON.stringify(request.id)}, "/workspace/.katcpt/plots")`,
    );
  } catch (cause) {
    append(stderr, `Could not save open plots: ${errorMessage(cause)}\n`);
  }

  const after = tree(instance);
  try {
    instance.runPython("import sys\nsys.stdout.flush()\nsys.stderr.flush()");
  } catch {
    // The user may have replaced the streams; nothing left to flush.
  }
  flushStreams();
  const changed: { path: string; data: Uint8Array }[] = [];
  const skipped: string[] = [];
  let changedBytes = 0;
  for (const [path, bytes] of after) {
    if (before.get(path) === hash(bytes)) continue;
    if (
      bytes.byteLength > MAX_FILE ||
      changedBytes + bytes.byteLength > MAX_CHANGES
    ) {
      skipped.push(path);
      continue;
    }
    changedBytes += bytes.byteLength;
    changed.push({ path, data: bytes });
  }
  const deleted = [...before.keys()].filter((path) => !after.has(path));

  return {
    stdout: stdout.join(""),
    stderr: stderr.join(""),
    ...(result !== undefined ? { result } : {}),
    ...(error !== undefined ? { error } : {}),
    files: changed,
    deleted,
    skipped,
    durationMs: Math.round(performance.now() - started),
  };
};

self.onmessage = async (event: MessageEvent<RunRequest>) => {
  if (event.data?.type !== "run") return;
  const request = event.data;
  try {
    const result = await run(request);
    post({ type: "done", id: request.id, result });
  } catch (cause) {
    // A setup failure (missing wheels, a broken runtime) has no partial
    // result to report; the client turns it into a tool error.
    post({
      type: "done",
      id: request.id,
      result: {
        stdout: "",
        stderr: "",
        error: errorMessage(cause),
        files: [],
        deleted: [],
        skipped: [],
        durationMs: 0,
        fatal: true,
      },
    });
  }
};
