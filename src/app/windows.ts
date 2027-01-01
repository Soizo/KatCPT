/** Window creation and Preferences lifecycle. Windows are created on demand;
 * no hidden chat or settings webview is prewarmed. */

import { LogicalPosition } from "@tauri-apps/api/dpi";
import { emit } from "@tauri-apps/api/event";
import { currentProfileId } from "./user-data";
import {
  getAllWebviewWindows,
  getCurrentWebviewWindow,
  WebviewWindow,
} from "@tauri-apps/api/webviewWindow";

export const PREFERENCES_WINDOW_LABEL = "preferences";
export const CHAT_WINDOW_PREFIX = "chat-";

export const isChatWindowLabel = (label: string) =>
  label === "main" || label.startsWith(CHAT_WINDOW_PREFIX);

export const isMainWindow = () => getCurrentWebviewWindow().label === "main";

export const isChatWindow = () =>
  isChatWindowLabel(getCurrentWebviewWindow().label);

const PREFERENCES_PAGE = "/preferences.html";

const BACKGROUND = { light: "#ffffff", dark: "#0a0a0a" } as const;

const windowBackground = () =>
  document.documentElement.classList.contains("dark")
    ? BACKGROUND.dark
    : BACKGROUND.light;

/** Native frame background follows the active theme so reveal does not flash. */
export const syncWindowBackground = () => {
  const current = getCurrentWebviewWindow();
  void current.setBackgroundColor(windowBackground()).catch(() => {});
};

/** Reveal after the first React commit so no blank frame is shown. */
export const revealWindow = () => {
  const current = getCurrentWebviewWindow();
  void current
    .show()
    .then(() => current.setFocus())
    .catch(() => {});
};

const chatLabel = () => `${CHAT_WINDOW_PREFIX}${crypto.randomUUID()}`;

/** Reveal a user-created window if its first React commit never signals. */
const armRevealFallback = (window: WebviewWindow) => {
  globalThis.setTimeout(async () => {
    try {
      const target = await WebviewWindow.getByLabel(window.label);
      if (target && !(await target.isVisible())) await target.show();
    } catch {
      // Closed before the fallback ran.
    }
  }, 3000);
};

/** Open a real chat window carrying its starting agent/session in the URL. */
export const openChatWindow = (
  options: {
    agentId?: string;
    sessionId?: string;
    fresh?: boolean;
    profileId?: string;
  } = {},
) => {
  const params = new URLSearchParams();
  // New chat windows inherit the opening window's Profile.
  params.set("profile", options.profileId ?? currentProfileId());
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
  armRevealFallback(created);
  return created;
};

let creating: Promise<WebviewWindow | null> | null = null;

const createPreferences = (url: string): Promise<WebviewWindow | null> => {
  if (creating) return creating;
  creating = (async () => {
    const existing = await WebviewWindow.getByLabel(PREFERENCES_WINDOW_LABEL);
    if (existing) return existing;
    const preferences = new WebviewWindow(PREFERENCES_WINDOW_LABEL, {
      url,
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
    armRevealFallback(preferences);
    return preferences;
  })().finally(() => {
    creating = null;
  });
  return creating;
};

const noOtherChatWindow = async (currentLabel: string) => {
  const windows = await getAllWebviewWindows().catch(
    () => [] as WebviewWindow[],
  );
  return !windows.some(
    (window) =>
      isChatWindowLabel(window.label) && window.label !== currentLabel,
  );
};

/** A Preferences window the person opened stays available while chat windows
 * remain, but is destroyed once the last chat window closes. */
export const keepPreferencesLoaded = () => {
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
};

export const closePreferencesWithLastChat = () => {
  const current = getCurrentWebviewWindow();
  if (!isChatWindowLabel(current.label)) return;
  void current
    .onCloseRequested(async () => {
      if (!(await noOtherChatWindow(current.label))) return;
      try {
        const preferences = await WebviewWindow.getByLabel(
          PREFERENCES_WINDOW_LABEL,
        );
        if (preferences) await preferences.destroy();
      } catch {
        // Preferences was already gone.
      }
    })
    .catch(() => {});
};

let opening = false;

export const openPreferencesWindow = (options?: {
  profileId?: string;
  section?: string;
  agentId?: string;
}) => {
  if (opening) return;
  opening = true;
  const profileId = options?.profileId ?? currentProfileId();
  const params = new URLSearchParams({ profile: profileId });
  if (options?.section) params.set("section", options.section);
  if (options?.agentId) params.set("agent", options.agentId);
  void (async () => {
    const windows = await getAllWebviewWindows().catch(
      () => [] as WebviewWindow[],
    );
    if (!windows.some((window) => isChatWindowLabel(window.label))) return;

    const existing = await WebviewWindow.getByLabel(PREFERENCES_WINDOW_LABEL);
    const target =
      existing ??
      (await createPreferences(`${PREFERENCES_PAGE}?${params.toString()}`));
    if (!target) return;
    await target.show();
    await target.unminimize();
    await target.setFocus();
    if (existing) {
      await emit("katcpt:preferences-open", {
        profileId,
        ...(options?.section ? { section: options.section } : {}),
        ...(options?.agentId ? { agentId: options.agentId } : {}),
      }).catch(() => {});
    }
  })()
    .catch((error) => console.error("preferences window failed", error))
    .finally(() => {
      opening = false;
    });
};
