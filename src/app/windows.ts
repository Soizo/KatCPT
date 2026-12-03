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

/** The native frame paints before the first web frame. Keep it on the same
 * background as the theme so the gap is never a white flash. */
const BACKGROUND = { light: "#ffffff", dark: "#0a0a0a" } as const;

const windowBackground = () =>
  document.documentElement.classList.contains("dark")
    ? BACKGROUND.dark
    : BACKGROUND.light;

/** Theme changes repaint the page, but the native frame outlives it. */
export const syncWindowBackground = () => {
  try {
    const current = getCurrentWebviewWindow();
    void current.setBackgroundColor(windowBackground()).catch(() => {});
  } catch {
    // A plain browser preview has no Tauri window metadata.
  }
};

/** Windows are created hidden because a webview shows an empty frame until
 * React commits. Reveal after commit so the window opens already painted. */
export const revealWindow = () => {
  try {
    const current = getCurrentWebviewWindow();
    void current
      .show()
      .then(() => current.setFocus())
      .catch(() => {});
  } catch {
    // A plain browser preview has no Tauri window metadata.
  }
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
    visible: false,
    backgroundColor: windowBackground(),
    titleBarStyle: "overlay",
    hiddenTitle: true,
    trafficLightPosition: new LogicalPosition(16, 28),
    dragDropEnabled: false,
  });
  void preferences.once("tauri://error", (event) => {
    console.error("preferences window failed", event);
  });
  // A script error in the second window must not leave it invisible.
  window.setTimeout(async () => {
    try {
      const target = await WebviewWindow.getByLabel(PREFERENCES_WINDOW_LABEL);
      if (target && !(await target.isVisible())) await target.show();
    } catch {
      // The window was closed before the fallback ran.
    }
  }, 3000);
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
