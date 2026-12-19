/** The webview inspector shortcut. Dev mode (or any dev build) arms it; the
 * Rust `toggle_devtools` command opens the native inspector, available in
 * release through the `devtools` Cargo feature. */

import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { DEV_BUILD } from "./defaults";
import type { KeyEventLike } from "./shortcuts";

/** Cmd/Ctrl+Shift+I or F12. F12 carries no primary modifier, so it lives here
 * rather than in the rebindable shortcut map (which requires one). */
export const isDevtoolsKey = (event: KeyEventLike): boolean => {
  if (event.isComposing) return false;
  if (event.key === "F12") return true;
  return (
    (event.metaKey || event.ctrlKey) &&
    event.shiftKey &&
    event.key.toLowerCase() === "i"
  );
};

export const toggleDevtools = (): void => {
  void invoke("toggle_devtools").catch((error) => {
    console.error("[devtools] toggle failed", error);
  });
};

/** Arm the inspector shortcut while Dev mode is on (always in a dev build). */
export const useDevtoolsShortcut = (devMode: boolean): void => {
  const enabled = devMode || DEV_BUILD;
  useEffect(() => {
    if (!enabled) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isDevtoolsKey(event)) return;
      event.preventDefault();
      toggleDevtools();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled]);
};
