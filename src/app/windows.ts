/** The Preferences webview. The chat stays in `main`; settings opens as a
 * second window that is warmed in the background, so showing it is instant. */

import { LogicalPosition } from "@tauri-apps/api/dpi";
import { emitTo, listen } from "@tauri-apps/api/event";
import {
  getAllWebviewWindows,
  getCurrentWebviewWindow,
  WebviewWindow,
} from "@tauri-apps/api/webviewWindow";

export const PREFERENCES_WINDOW_LABEL = "preferences";
export const CHAT_WINDOW_PREFIX = "chat-";

/** `main` is the launch window; every extra chat gets a unique `chat-` label
 * so the capability glob and the close handling can recognize both. */
export const isChatWindowLabel = (label: string) =>
  label === "main" || label.startsWith(CHAT_WINDOW_PREFIX);

/** A plain browser preview has no Tauri window metadata; treat it as main so
 * the development preview still remembers the active session. */
export const isMainWindow = () => {
  try {
    return getCurrentWebviewWindow().label === "main";
  } catch {
    return true;
  }
};

/** A chat window can switch sessions in place; Preferences can only open a
 * new one. */
export const isChatWindow = () => {
  try {
    return isChatWindowLabel(getCurrentWebviewWindow().label);
  } catch {
    return true;
  }
};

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

const chatLabel = () => {
  const id =
    typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${CHAT_WINDOW_PREFIX}${id}`;
};

export const CHAT_ADOPT_EVENT = "katcpt:adopt-window";
export const CHAT_READY_EVENT = "katcpt:chat-warm-ready";

/** A chat window loaded in the background so opening the next one is instant:
 * the bundle is already parsed. It stays hidden until adopted, then an event
 * switches it to the target agent/session without a reload. */
export const isChatWarmup = () =>
  new URLSearchParams(window.location.search).get(WARM_PARAM) === "1";

type SpareChat = { label: string; window: WebviewWindow; ready: boolean };
let spareChat: SpareChat | null = null;

const destroySpareChat = () => {
  const spare = spareChat;
  spareChat = null;
  if (spare) void spare.window.destroy().catch(() => {});
};

const createSpareChat = () => {
  if (spareChat || mainClosing) return;
  const label = chatLabel();
  const win = new WebviewWindow(label, {
    url: `/index.html?new=1&${WARM_PARAM}=1`,
    title: "KatCPT",
    width: 1100,
    height: 750,
    minWidth: 720,
    minHeight: 520,
    center: true,
    resizable: true,
    focus: false,
    visible: false,
    backgroundColor: windowBackground(),
    titleBarStyle: "overlay",
    hiddenTitle: true,
    trafficLightPosition: new LogicalPosition(16, 28),
    dragDropEnabled: false,
  });
  spareChat = { label, window: win, ready: false };
  void win.once("tauri://error", () => {
    if (spareChat?.label === label) spareChat = null;
  });
  void win.once("tauri://destroyed", () => {
    if (spareChat?.label === label) spareChat = null;
  });
};

/** The launch window keeps one spare chat warm; extra windows do not. */
export const prewarmChatWindow = () => {
  if (isMainWindow()) createSpareChat();
};

export const scheduleChatWarmup = () => {
  if (!isMainWindow()) return;
  const idle = (
    window as Window & {
      requestIdleCallback?: (
        cb: () => void,
        opts?: { timeout: number },
      ) => number;
    }
  ).requestIdleCallback;
  if (idle) idle(prewarmChatWindow, { timeout: 3000 });
  else setTimeout(prewarmChatWindow, 1500);
};

void listen<{ label: string }>(CHAT_READY_EVENT, (event) => {
  if (spareChat && event.payload?.label === spareChat.label)
    spareChat.ready = true;
}).catch(() => {});

/** Open another chat window. `sessionId` duplicates an existing conversation;
 * otherwise the window starts on a fresh session. A ready prewarmed spare is
 * adopted (instant); otherwise a new window loads the bundle. */
export const openChatWindow = (
  options: { agentId?: string; sessionId?: string; fresh?: boolean } = {},
) => {
  if (spareChat?.ready) {
    const spare = spareChat;
    spareChat = null;
    void emitTo(spare.label, CHAT_ADOPT_EVENT, {
      label: spare.label,
      agentId: options.agentId,
      sessionId: options.sessionId,
      fresh: !options.sessionId,
    }).catch(() => {});
    void spare.window
      .show()
      .then(() => spare.window.setFocus())
      .catch(() => {});
    scheduleChatWarmup();
    return spare.window;
  }
  const params = new URLSearchParams();
  if (options.agentId) params.set("agent", options.agentId);
  if (options.sessionId) params.set("session", options.sessionId);
  else params.set("new", "1");
  const label = chatLabel();
  const created = new WebviewWindow(label, {
    url: `/index.html?${params.toString()}`,
    title: "KatCPT",
    width: 1100,
    height: 750,
    minWidth: 720,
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
  void created.once("tauri://error", (event) => {
    console.error("chat window failed", event);
  });
  // A script error in a created window must not leave it invisible.
  window.setTimeout(async () => {
    try {
      const target = await WebviewWindow.getByLabel(label);
      if (target && !(await target.isVisible())) await target.show();
    } catch {
      // The window was closed before the fallback ran.
    }
  }, 3000);
  return created;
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
  // Only the launch window warms settings; extra chat windows would race the
  // same label and add nothing when settings is already loaded.
  if (!isMainWindow() || warmed || mainClosing) return;
  void createPreferences(true).catch((error) =>
    console.error("preferences warmup failed", error),
  );
};

/** Warming is invisible work, so wait until the chat window is idle; a
 * platform without idle callbacks still warms shortly after launch. */
export const schedulePreferencesWarmup = () => {
  if (!isMainWindow()) return;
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

const noOtherChatWindow = async (currentLabel: string) => {
  const windows = await getAllWebviewWindows().catch(
    () => [] as WebviewWindow[],
  );
  return !windows.some(
    (window) =>
      isChatWindowLabel(window.label) &&
      window.label !== currentLabel &&
      window.label !== spareChat?.label,
  );
};

/** Closing settings keeps the warmed window loaded for the next instant
 * open. Once every chat window is gone, close for real so the app can exit. */
export const keepPreferencesLoaded = () => {
  try {
    const current = getCurrentWebviewWindow();
    void current
      .onCloseRequested(async (event) => {
        event.preventDefault();
        if (await noOtherChatWindow(current.label)) {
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

/** Settings must not outlive every chat window. Closing the last one destroys
 * Preferences whether it is hidden or on screen; while another chat window
 * remains, settings stays loaded. */
export const closePreferencesWithLastChat = () => {
  try {
    const current = getCurrentWebviewWindow();
    if (!isChatWindowLabel(current.label)) return;
    void current
      .onCloseRequested(async () => {
        if (!(await noOtherChatWindow(current.label))) return;
        mainClosing = true;
        destroySpareChat();
        try {
          const preferences = await WebviewWindow.getByLabel(
            PREFERENCES_WINDOW_LABEL,
          );
          if (preferences) await preferences.destroy();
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
  // Settings needs at least one chat window to follow; with none the window
  // would immediately be closed again.
  const windows = await getAllWebviewWindows().catch(
    () => [] as WebviewWindow[],
  );
  if (!windows.some((window) => isChatWindowLabel(window.label))) return;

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
