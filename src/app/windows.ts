/** The Preferences webview. The chat stays in `main`; settings always opens
 * as a second window, or focuses the one already open. */

import { LogicalPosition } from "@tauri-apps/api/dpi";
import {
  getCurrentWebviewWindow,
  WebviewWindow,
} from "@tauri-apps/api/webviewWindow";

export const PREFERENCES_WINDOW_LABEL = "preferences";
export const PREFERENCES_WINDOW_PARAM = "window";
export const PREFERENCES_WINDOW_VALUE = "preferences";

export const isPreferencesWindow = () => {
  try {
    if (getCurrentWebviewWindow().label === PREFERENCES_WINDOW_LABEL)
      return true;
  } catch {
    // A plain browser preview has no Tauri window metadata.
  }
  return (
    new URLSearchParams(window.location.search).get(
      PREFERENCES_WINDOW_PARAM,
    ) === PREFERENCES_WINDOW_VALUE
  );
};

let opening = false;

const open = async () => {
  const existing = await WebviewWindow.getByLabel(PREFERENCES_WINDOW_LABEL);
  if (existing) {
    await existing.show();
    await existing.unminimize();
    await existing.setFocus();
    return;
  }

  const preferences = new WebviewWindow(PREFERENCES_WINDOW_LABEL, {
    url: `/?${PREFERENCES_WINDOW_PARAM}=${PREFERENCES_WINDOW_VALUE}`,
    title: "Preferences",
    width: 900,
    height: 720,
    minWidth: 680,
    minHeight: 520,
    center: true,
    resizable: true,
    focus: true,
    titleBarStyle: "overlay",
    hiddenTitle: true,
    trafficLightPosition: new LogicalPosition(16, 28),
    dragDropEnabled: false,
  });
  void preferences.once("tauri://error", (event) => {
    console.error("preferences window failed", event);
  });
};

/** Opening is async, but the settings button only needs to start it. A rapid
 * second click waits for the first attempt instead of racing the label. */
export const openPreferencesWindow = () => {
  if (opening) return;
  opening = true;
  void open()
    .catch((error) => console.error("preferences window failed", error))
    .finally(() => {
      opening = false;
    });
};
