/** The Preferences webview. The chat stays in `main`; settings opens as a
 * second window that is warmed in the background, so showing it is instant. */

import { LogicalPosition } from "@tauri-apps/api/dpi";
import {
  getCurrentWebviewWindow,
  WebviewWindow,
} from "@tauri-apps/api/webviewWindow";

export const PREFERENCES_WINDOW_LABEL = "preferences";

/** The settings UI lives in its own HTML entry, so its webview never parses
 * the chat runtime, transcript elements or highlighter bundles. */
const PREFERENCES_PAGE = "/preferences.html";
const WARM_PARAM = "warm";

/** A warmed window loads and renders, but stays hidden until the user asks
 * for it; the warm page must not reveal itself on mount. */
export const isPreferencesWarmup = () =>
  new URLSearchParams(window.location.search).get(WARM_PARAM) === "1";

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

let creating: Promise<{ window: WebviewWindow; warm: boolean } | null> | null =
  null;
// Whether the window that exists right now was created as a warm-up.
let warmed = false;
// The chat window is closing; a warm-up created now would keep the app alive.
let mainClosing = false;

const createPreferences = (warm: boolean) => {
  if (creating) return creating;
  creating = (async () => {
    const existing = await WebviewWindow.getByLabel(PREFERENCES_WINDOW_LABEL);
    if (existing) return { window: existing, warm: warmed };
    if (mainClosing) return null;

    const preferences = new WebviewWindow(PREFERENCES_WINDOW_LABEL, {
      url: `${PREFERENCES_PAGE}${warm ? `?${WARM_PARAM}=1` : ""}`,
      title: "Preferences",
      width: 900,
      height: 720,
      minWidth: 680,
      minHeight: 520,
      center: true,
      resizable: true,
      focus: !warm,
      visible: false,
      backgroundColor: windowBackground(),
      titleBarStyle: "overlay",
      hiddenTitle: true,
      trafficLightPosition: new LogicalPosition(16, 28),
      dragDropEnabled: false,
    });
    warmed = warm;
    void preferences.once("tauri://error", (event) => {
      console.error("preferences window failed", event);
    });
    void preferences.once("tauri://destroyed", () => {
      warmed = false;
    });
    // A script error in a user-opened window must not leave it invisible.
    if (!warm)
      window.setTimeout(async () => {
        try {
          const target = await WebviewWindow.getByLabel(
            PREFERENCES_WINDOW_LABEL,
          );
          if (target && !(await target.isVisible())) await target.show();
        } catch {
          // The window was closed before the fallback ran.
        }
      }, 3000);
    return { window: preferences, warm };
  })().finally(() => {
    creating = null;
  });
  return creating;
};

/** Load the settings webview once the chat window is idle. The window stays
 * hidden; the first open then only has to show it. */
export const prewarmPreferencesWindow = () => {
  if (warmed || mainClosing) return;
  void createPreferences(true).catch((error) =>
    console.error("preferences warmup failed", error),
  );
};

/** Warming is invisible work, so wait until the chat window is idle; a
 * platform without idle callbacks still warms shortly after launch. */
export const schedulePreferencesWarmup = () => {
  const idle = (
    window as Window & {
      requestIdleCallback?: (
        callback: () => void,
        options?: { timeout: number },
      ) => number;
    }
  ).requestIdleCallback;
  if (idle) idle(prewarmPreferencesWindow, { timeout: 2500 });
  else setTimeout(prewarmPreferencesWindow, 1200);
};

/** Closing settings keeps the warmed window loaded for the next instant
 * open. Once the chat window is gone, close for real so the app can exit. */
export const keepPreferencesLoaded = () => {
  try {
    const current = getCurrentWebviewWindow();
    void current
      .onCloseRequested(async (event) => {
        event.preventDefault();
        const main = await WebviewWindow.getByLabel("main");
        if (!main) {
          await current.destroy();
          return;
        }
        await current.hide();
      })
      .catch(() => {});
  } catch {
    // A plain browser preview has no Tauri window metadata.
  }
};

/** Closing the chat with settings merely hidden would leave the app running
 * with no visible window, so drop the hidden warm window first. */
export const dropHiddenPreferences = () => {
  try {
    const current = getCurrentWebviewWindow();
    void current
      .onCloseRequested(async () => {
        mainClosing = true;
        try {
          const preferences = await WebviewWindow.getByLabel(
            PREFERENCES_WINDOW_LABEL,
          );
          if (preferences && !(await preferences.isVisible()))
            await preferences.destroy();
        } catch {
          // The settings window was already gone.
        }
      })
      .catch(() => {});
  } catch {
    // A plain browser preview has no Tauri window metadata.
  }
};

const open = async () => {
  const existing = await WebviewWindow.getByLabel(PREFERENCES_WINDOW_LABEL);
  if (existing) {
    await existing.show();
    await existing.unminimize();
    await existing.setFocus();
    return;
  }

  const created = await createPreferences(false);
  // If a warm-up was already in flight, its page waits for this show.
  if (created?.warm) {
    await created.window.show();
    await created.window.setFocus();
  }
};

let opening = false;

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
