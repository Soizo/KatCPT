/** The file tool's backend: a virtual `/workspace` filesystem over the
 * session's workspace commands. The model sees POSIX paths; Rust keeps the
 * real root, the `.git` denial and the symlink checks. */

import { invoke } from "@tauri-apps/api/core";
import { memoryStore, type ReadStateStore } from "@better-fs-tools/read";
import {
  containsPosix,
  posixPaths,
  resolvePosix,
  type DirectoryEntry,
  type FileSystemError,
  type ListOptions,
  type ListOutcome,
  type MutateOptions,
  type MutationOutcome,
  type OpenFile,
  type OpenOptions,
  type OpenOutcome,
  type StatOutcome,
  type WritableFileSystem,
  type WriteOptions,
} from "@better-fs-tools/fs";
import { errorMessage } from "./error-message";
import { decodeBase64, encodeBase64 } from "./workspace";
import { profileForSession } from "./session-index";

const ROOT = "/workspace";
const MAX_BYTES = 8 * 1024 * 1024;
const BACKEND_ID = "katcpt-workspace";
const READ_STATE_LIMIT = 32;

/** One read-before-write store per conversation, kept across runs so a file
 * read or written in an earlier turn can be edited without reading it again.
 * The package's own store has an entry cap and a TTL; the map adds a session
 * cap and refreshes the oldest entry on use. */
const readStates = new Map<string, ReadStateStore>();

export const workspaceReadState = (
  agent: string,
  session: string,
): ReadStateStore => {
  const key = `${agent}:${session}`;
  const existing = readStates.get(key);
  if (existing) {
    readStates.delete(key);
    readStates.set(key, existing);
    return existing;
  }
  const state = memoryStore();
  if (readStates.size >= READ_STATE_LIMIT) {
    const oldest = readStates.keys().next().value;
    if (oldest !== undefined) readStates.delete(oldest);
  }
  readStates.set(key, state);
  return state;
};

type StatResponse = {
  exists: boolean;
  kind: string;
  size: number;
  mtimeMs: number;
  version: string;
  missingDirectories: string[];
};

type DirListingResponse = {
  entries: { name: string; kind: string }[];
  truncated: boolean;
};

type Resolved = { virtual: string; relative: string };

const denied = (detail: string): FileSystemError => ({
  reason: "dangerous-path",
  detail,
});

const io = (cause: unknown): FileSystemError => ({
  reason: "io",
  detail: errorMessage(cause),
});

const virtualPath = (relative: string): string =>
  relative ? `${ROOT}/${relative}` : ROOT;

/** Resolve a model path against the virtual root. Traversal, the app's
 * repository metadata (`.git` ASCII case-insensitively) and Windows trailing
 * dot/space or ADS aliases are refused before any command runs. */
export const resolveWorkspacePath = (
  path: string,
): Resolved | FileSystemError => {
  const virtual = resolvePosix(ROOT, path);
  if (!containsPosix(ROOT, virtual)) {
    return { reason: "outside-allowed-roots" };
  }
  const relative = virtual === ROOT ? "" : virtual.slice(ROOT.length + 1);
  const segments = relative.split("/");
  if (segments.some((part) => part.toLowerCase() === ".git")) {
    return denied("the workspace repository is managed by the app");
  }
  if (
    segments.some(
      (part) => part.endsWith(".") || part.endsWith(" ") || part.includes(":"),
    )
  ) {
    return denied("invalid workspace path component");
  }
  return { virtual, relative };
};

const isError = (value: Resolved | FileSystemError): value is FileSystemError =>
  "reason" in value;

const entryType = (kind: string): DirectoryEntry["type"] =>
  kind === "directory" ? "directory" : kind === "file" ? "file" : "other";

/** One conversation's workspace as the file tools' backend. */
export const workspaceFileSystem = ({
  agent,
  session,
}: {
  agent: string;
  session: string;
}): WritableFileSystem => {
  const statPath = async (
    resolved: Resolved,
    signal?: AbortSignal,
  ): Promise<StatOutcome> => {
    if (signal?.aborted) return { ok: false, error: { reason: "aborted" } };
    let response: StatResponse;
    try {
      response = await invoke<StatResponse>("workspace_stat", {
        agent,
        session,
        path: resolved.relative,
        profile: profileForSession(session),
      });
    } catch (cause) {
      return { ok: false, error: io(cause) };
    }
    if (!response.exists) {
      return {
        ok: true,
        stat: {
          exists: false,
          resolvedPath: resolved.virtual,
          displayPath: resolved.virtual,
          missingDirectories: response.missingDirectories.map(virtualPath),
        },
      };
    }
    if (response.kind === "symlink") {
      return {
        ok: false,
        error: denied("workspace symlinks are not readable"),
      };
    }
    if (response.kind !== "file") {
      return {
        ok: false,
        error: {
          reason: "not-a-file",
          kind: response.kind === "directory" ? "directory" : "other",
          target: {
            resolvedPath: resolved.virtual,
            displayPath: resolved.virtual,
          },
        },
      };
    }
    return {
      ok: true,
      stat: {
        exists: true,
        resolvedPath: resolved.virtual,
        displayPath: resolved.virtual,
        size: response.size,
        mtimeMs: response.mtimeMs,
        identity: null,
        version: response.version,
        mode: null,
        hardLinks: null,
      },
    };
  };

  const open = async (
    path: string,
    options: OpenOptions,
  ): Promise<OpenOutcome> => {
    const resolved = resolveWorkspacePath(path);
    if (isError(resolved)) return { ok: false, error: resolved };
    if (options.signal?.aborted)
      return { ok: false, error: { reason: "aborted" } };
    const stat = await statPath(resolved, options.signal);
    if (!stat.ok) return stat;
    if (!stat.stat.exists) return { ok: false, error: { reason: "not-found" } };
    if (stat.stat.size > MAX_BYTES) {
      return {
        ok: false,
        error: {
          reason: "too-large",
          limit: MAX_BYTES,
          size: stat.stat.size,
        },
      };
    }
    let encoded: string | null;
    try {
      encoded = await invoke<string | null>("workspace_read", {
        agent,
        session,
        path: resolved.relative,
        profile: profileForSession(session),
      });
    } catch (cause) {
      return { ok: false, error: io(cause) };
    }
    if (encoded === null) {
      return {
        ok: false,
        error: { reason: "io", detail: "the file could not be read" },
      };
    }
    const bytes = decodeBase64(encoded);
    const openedVersion = stat.stat.version;
    let used = false;
    const file: OpenFile = {
      info: {
        resolvedPath: resolved.virtual,
        displayPath: resolved.virtual,
        size: bytes.byteLength,
        mtimeMs: stat.stat.mtimeMs,
        identity: null,
        mimeType: null,
        version: stat.stat.version,
      },
      bytes: () => {
        if (used) throw new TypeError("workspace file bytes are single-use");
        used = true;
        return (async function* () {
          yield bytes;
        })();
      },
      verify: async () => {
        const next = await statPath(resolved);
        if (!next.ok) return next;
        const nextStat = next.stat;
        if (!nextStat.exists) return { ok: true, changed: true };
        return {
          ok: true,
          changed: nextStat.version !== openedVersion,
        };
      },
      close: async () => {},
    };
    return { ok: true, file };
  };

  const list = async (
    path: string,
    options: ListOptions,
  ): Promise<ListOutcome> => {
    const resolved = resolveWorkspacePath(path);
    if (isError(resolved)) return { ok: false, error: resolved };
    if (options.signal?.aborted)
      return { ok: false, error: { reason: "aborted" } };
    try {
      const response = await invoke<DirListingResponse>("workspace_list_dir", {
        agent,
        session,
        path: resolved.relative,
        limit: options.limit,
        profile: profileForSession(session),
      });
      return {
        ok: true,
        entries: response.entries.map((entry) => ({
          name: entry.name,
          type: entryType(entry.kind),
        })),
        truncated: response.truncated,
      };
    } catch (cause) {
      return { ok: false, error: io(cause) };
    }
  };

  const stat = async (
    path: string,
    options: OpenOptions = {},
  ): Promise<StatOutcome> => {
    const resolved = resolveWorkspacePath(path);
    if (isError(resolved)) return { ok: false, error: resolved };
    return statPath(resolved, options.signal);
  };

  const write = async (
    path: string,
    bytes: Uint8Array,
    options: WriteOptions,
  ): Promise<MutationOutcome> => {
    const resolved = resolveWorkspacePath(path);
    if (isError(resolved)) return { ok: false, error: resolved };
    if (options.signal?.aborted)
      return { ok: false, error: { reason: "aborted" } };
    const current = await statPath(resolved, options.signal);
    if (!current.ok) return current;
    if (options.precondition.kind === "absent" && current.stat.exists) {
      return { ok: false, error: { reason: "exists" } };
    }
    if (
      options.precondition.kind === "version" &&
      (!current.stat.exists ||
        current.stat.version !== options.precondition.version)
    ) {
      return { ok: false, error: { reason: "changed" } };
    }
    if (
      !current.stat.exists &&
      !options.createParents &&
      current.stat.missingDirectories.length > 0
    ) {
      return {
        ok: false,
        error: {
          reason: "not-found",
          detail: "the parent directory does not exist",
        },
      };
    }
    const createdDirectories =
      !current.stat.exists && options.createParents
        ? current.stat.missingDirectories
        : [];
    if (bytes.byteLength > MAX_BYTES) {
      return {
        ok: false,
        error: {
          reason: "too-large",
          limit: MAX_BYTES,
          size: bytes.byteLength,
        },
      };
    }
    try {
      await invoke("workspace_write", {
        agent,
        session,
        path: resolved.relative,
        data: encodeBase64(bytes),
        profile: profileForSession(session),
      });
    } catch (cause) {
      return { ok: false, error: io(cause) };
    }
    const after = await statPath(resolved, options.signal);
    if (!after.ok) return after;
    return {
      ok: true,
      file: {
        resolvedPath: resolved.virtual,
        displayPath: resolved.virtual,
        version: after.stat.exists ? after.stat.version : null,
        identity: null,
        size: bytes.byteLength,
        createdDirectories,
      },
    };
  };

  const remove = async (
    path: string,
    options: MutateOptions,
  ): Promise<MutationOutcome> => {
    const resolved = resolveWorkspacePath(path);
    if (isError(resolved)) return { ok: false, error: resolved };
    if (options.signal?.aborted)
      return { ok: false, error: { reason: "aborted" } };
    const current = await statPath(resolved, options.signal);
    if (!current.ok) return current;
    if (!current.stat.exists)
      return { ok: false, error: { reason: "not-found" } };
    if (options.precondition.kind === "absent") {
      return { ok: false, error: { reason: "exists" } };
    }
    if (
      options.precondition.kind === "version" &&
      current.stat.version !== options.precondition.version
    ) {
      return { ok: false, error: { reason: "changed" } };
    }
    try {
      await invoke("workspace_remove", {
        agent,
        session,
        path: resolved.relative,
        profile: profileForSession(session),
      });
    } catch (cause) {
      return { ok: false, error: io(cause) };
    }
    return {
      ok: true,
      file: {
        resolvedPath: resolved.virtual,
        displayPath: resolved.virtual,
        version: null,
        identity: null,
        size: null,
        createdDirectories: [],
      },
    };
  };

  return {
    id: BACKEND_ID,
    capabilities: { identity: false },
    paths: posixPaths,
    open,
    list,
    stat,
    write,
    remove,
    writeCapabilities: { compareAndSwap: false },
  };
};
