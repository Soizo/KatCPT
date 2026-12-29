/** Webview inspector shortcut, armed only when Developer Tools is enabled.
 * In a development build the preference seeds on by default. */

import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { KeyEventLike } from "./shortcuts";

/** Cmd/Ctrl+Alt+I or F12. F12 carries no primary modifier, so it lives here
 * rather than in the rebindable shortcut map (which requires one). */
export const isDevtoolsKey = (event: KeyEventLike): boolean => {
  if (event.isComposing) return false;
  if (event.key === "F12") return true;
  return (
    (event.metaKey || event.ctrlKey) &&
    event.altKey &&
    event.key.toLowerCase() === "i"
  );
};

export const toggleDevtools = (): void => {
  void invoke("toggle_devtools").catch((error) => {
    console.error("[devtools] toggle failed", error);
  });
};

/** Arm the inspector shortcut while Developer Tools is on. */
export const useDevtoolsShortcut = (devMode: boolean): void => {
  const enabled = devMode;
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
