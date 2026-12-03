/** One conversation's workspace: the session folder's `workspace/` directory.
 *
 * The Python worker gets a snapshot of it, and the files it changed come back
 * through these commands. Bytes cross the Tauri IPC as base64; paths are
 * validated in Rust before anything touches the disk. */

import { invoke } from "@tauri-apps/api/core";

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
    });
  }
};

export const removeWorkspaceFiles = async (
  agent: string,
  session: string,
  paths: string[],
): Promise<void> => {
  for (const path of paths) {
    await invoke("workspace_remove", { agent, session, path });
  }
};

/** One file for a transcript card; a missing file reads as null. */
export const readWorkspaceFile = async (
  agent: string,
  session: string,
  path: string,
): Promise<string | null> =>
  invoke<string | null>("workspace_read", { agent, session, path });
