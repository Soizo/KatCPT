/** Window-level effects shared by the chat and the preferences webviews:
 * document language/theme/fonts, the provider catalog cache, external links
 * and the cross-window store sync. Chat-runtime code stays in App. */

import { useEffect } from "react";
import { currentChatAgent } from "./chat-agents";
import i18n from "./i18n";
import { handleLinkActivation } from "./external-link";
import { applyFonts } from "./fonts";
import { loadCatalog } from "./model-catalog";
import {
  actionForCombo,
  canDispatchShortcut,
  comboFromEvent,
} from "./shortcuts";
import { useDevtoolsShortcut } from "./devtools";
import { setDetailedErrorLogging } from "./error-log";
import { installImeEnterGuard } from "./ime";
import { installSelectAllGuard } from "./select-all";
import { isChatWindow, openChatWindow, openPreferencesWindow } from "./windows";
import {
  onOtherWindowCatalogChange,
  onOtherWindowSessionMetaChange,
  onOtherWindowUserDataChange,
} from "./window-sync";
import {
  readAgents,
  refreshSessionIndex,
  syncUserDataFromDisk,
  type Prefs,
} from "./user-data";

/** Push the stored preferences onto the document. Called before the first
 * render so the first paint already has the right theme and font. */
export const applyDocumentPrefs = (prefs: Prefs) => {
  void i18n.changeLanguage(prefs.language);
  document.documentElement.lang = prefs.language;
  applyFonts(prefs.fonts);
  window.dispatchEvent(
    new CustomEvent("katcpt:theme", { detail: prefs.theme }),
  );
};

export const useWindowEffects = (prefs: Prefs) => {
  useEffect(() => {
    applyDocumentPrefs(prefs);
  }, [prefs]);

  useDevtoolsShortcut(prefs.devMode);
  // Global IME candidate-commit Enter guard for both chat and Settings.
  useEffect(() => installImeEnterGuard(), []);
  // Real transcript ⌘A outside native fields (falls through in Settings).
  useEffect(() => installSelectAllGuard(), []);
  useEffect(() => {
    setDetailedErrorLogging(prefs.devMode);
    return () => setDetailedErrorLogging(false);
  }, [prefs.devMode]);

  // Restore only the local catalog cache. Refreshing models.dev is triggered
  // on demand when Models opens or the person presses Refresh.
  useEffect(() => {
    void loadCatalog().catch(() => {});
  }, []);

  // Shortcuts are user preferences, so they are matched on the page rather
  // than in a native menu. Both windows share the stored bindings.
  useEffect(() => {
    const openChat = (options: {
      agentId?: string;
      sessionId?: string;
      fresh?: boolean;
    }) => {
      try {
        openChatWindow(options);
      } catch (error) {
        console.error("chat window failed", error);
      }
    };
    // A chat window opens new windows with its own agent; Preferences uses
    // the stored active agent rather than window focus history.
    const newWindowAgent = () =>
      currentChatAgent() ?? readAgents().activeAgentId;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target;
      const editable =
        target instanceof HTMLElement &&
        Boolean(
          target.closest(
            'input, textarea, select, [contenteditable=""], [contenteditable="true"]',
          ),
        );
      if (!canDispatchShortcut(event, editable)) return;
      const action = actionForCombo(prefs.shortcuts, comboFromEvent(event));
      if (!action) return;
      event.preventDefault();
      switch (action) {
        case "openPreferences":
          openPreferencesWindow();
          break;
        case "newWindow":
          openChat({ agentId: newWindowAgent(), fresh: true });
          break;
        case "newSession":
          // A chat window swaps in place; Preferences can only open one.
          if (isChatWindow())
            window.dispatchEvent(new CustomEvent("katcpt:new-session"));
          else openChat({ agentId: newWindowAgent(), fresh: true });
          break;
        case "duplicateWindow":
          if (isChatWindow())
            window.dispatchEvent(new CustomEvent("katcpt:duplicate-window"));
          break;
        case "findInSession":
          if (isChatWindow())
            window.dispatchEvent(new CustomEvent("katcpt:find-in-session"));
          break;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [prefs.shortcuts]);

  // Links never load in the webview: it can reach the user's store over IPC.
  // Both windows share one handler, and both activation paths are captured.
  useEffect(() => {
    const onActivate = (event: MouseEvent) => handleLinkActivation(event);
    document.addEventListener("click", onActivate, true);
    document.addEventListener("auxclick", onActivate, true);
    return () => {
      document.removeEventListener("click", onActivate, true);
      document.removeEventListener("auxclick", onActivate, true);
    };
  }, []);

  // Selection copy carries plain text only: rendered prose would otherwise put
  // text/html on the pasteboard. An empty selection (a textarea's own copy, an
  // image) is left to the native path; a prevented event belongs to a richer
  // handler (the Lexical composer copies node text), and the composer's
  // image/attachment paste is a separate path.
  useEffect(() => {
    const onCopy = (event: ClipboardEvent) => {
      if (event.defaultPrevented) return;
      const text = window.getSelection()?.toString() ?? "";
      if (!text || !event.clipboardData) return;
      event.clipboardData.setData("text/plain", text);
      event.preventDefault();
    };
    document.addEventListener("copy", onCopy);
    return () => document.removeEventListener("copy", onCopy);
  }, []);

  // Each webview keeps its own store cache; the other window's writes arrive
  // as events. Re-read once on mount too, in case a write landed before the
  // listener was registered.
  useEffect(() => {
    let disposed = false;
    const unlisteners: (() => void)[] = [];
    const track = (pending: Promise<() => void>) =>
      void pending.then((unlisten) => {
        if (disposed) unlisten();
        else unlisteners.push(unlisten);
      });
    track(onOtherWindowUserDataChange(() => void syncUserDataFromDisk(true)));
    track(onOtherWindowSessionMetaChange(() => void refreshSessionIndex()));
    track(onOtherWindowCatalogChange(() => void loadCatalog().catch(() => {})));
    void syncUserDataFromDisk();
    return () => {
      disposed = true;
      for (const unlisten of unlisteners) unlisten();
    };
  }, []);
};
