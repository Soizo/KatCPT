/** One conversation's workspace: the session folder's `workspace/` directory.
 *
 * The Python worker gets a snapshot of it, and the files it changed come back
 * through these commands. Bytes cross the Tauri IPC as base64; paths are
 * validated in Rust before anything touches the disk. */

import { invoke } from "@tauri-apps/api/core";
import { profileForSession } from "./session-index";

export type WorkspaceSnapshot = {
  files: { path: string; data: string }[];
  skipped: string[];
  total: number;
};

/** A file a run produced or changed, as the transcript and the card need it. */
export type WorkspaceFile = {
  path: string;
  mime: string;
  bytes: number;
};

const MIME: Record<string, string> = {
  csv: "text/csv",
  gif: "image/gif",
  htm: "text/html",
  html: "text/html",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  js: "text/javascript",
  json: "application/json",
  md: "text/markdown",
  pdf: "application/pdf",
  png: "image/png",
  py: "text/x-python",
  svg: "image/svg+xml",
  txt: "text/plain",
  wav: "audio/wav",
  webp: "image/webp",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  zip: "application/zip",
};

export const mimeFor = (path: string): string => {
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return MIME[extension] ?? "application/octet-stream";
};

export const isImage = (file: WorkspaceFile): boolean =>
  file.mime.startsWith("image/");

/** `/workspace/foo.png` (and the bare `workspace/foo.png`) addresses the open
 * session's workspace in model-written markdown. Everything else keeps its
 * ordinary URL semantics, and traversal never reaches the filesystem. */
export const workspacePathFromSrc = (
  src: string | undefined,
): string | null => {
  if (!src) return null;
  let value = src.split(/[?#]/, 1)[0] ?? src;
  try {
    value = decodeURIComponent(value);
  } catch {
    // A malformed escape stays an ordinary URL; the read would reject it.
  }
  const prefix = ["/workspace/", "workspace/"].find((candidate) =>
    value.startsWith(candidate),
  );
  if (!prefix) return null;
  const path = value.slice(prefix.length).replace(/^\/+/, "");
  if (!path) return null;
  if (path.split("/").some((part) => part === "." || part === "..")) {
    return null;
  }
  return path;
};

export const decodeBase64 = (value: string): Uint8Array<ArrayBuffer> => {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
};

export const encodeBase64 = (bytes: Uint8Array): string => {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
};

export const readWorkspaceSnapshot = (
  agent: string,
  session: string,
): Promise<WorkspaceSnapshot> =>
  invoke<WorkspaceSnapshot>("workspace_snapshot", {
    agent,
    session,
    limit: 0,
    profile: profileForSession(session),
  });

export const writeWorkspaceFiles = async (
  agent: string,
  session: string,
  files: { path: string; data: Uint8Array }[],
): Promise<void> => {
  for (const file of files) {
    await invoke("workspace_write", {
      agent,
      session,
      path: file.path,
      data: encodeBase64(file.data),
      profile: profileForSession(session),
    });
  }
};

export const removeWorkspaceFiles = async (
  agent: string,
  session: string,
  paths: string[],
): Promise<void> => {
  for (const path of paths) {
    await invoke("workspace_remove", {
      agent,
      session,
      path,
      profile: profileForSession(session),
    });
  }
};

/** One file for a transcript card; a missing file reads as null. */
export const readWorkspaceFile = async (
  agent: string,
  session: string,
  path: string,
): Promise<string | null> =>
  invoke<string | null>("workspace_read", {
    agent,
    session,
    path,
    profile: profileForSession(session),
  });

/** Select the file in Finder (or the platform file manager). */
export const revealWorkspaceFile = async (
  agent: string,
  session: string,
  path: string,
): Promise<void> => {
  await invoke("reveal_workspace_file", {
    agent,
    session,
    path,
    profile: profileForSession(session),
  });
};
