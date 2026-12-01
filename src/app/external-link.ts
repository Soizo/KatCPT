import { invoke } from "@tauri-apps/api/core";

/** Open an external http(s) URL in the system browser via the opener plugin. */
export const openExternal = (url: string): void => {
  void invoke("open_url", { url }).catch(() => {});
};
