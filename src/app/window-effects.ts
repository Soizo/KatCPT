/** Window-level effects shared by the chat and the preferences webviews:
 * document language/theme/fonts, the provider catalog cache, external links
 * and the cross-window store sync. Chat-runtime code stays in App. */

import { useEffect } from "react";
import i18n from "./i18n";
import { openExternal } from "./external-link";
import { applyFonts } from "./fonts";
import { loadCatalog } from "./model-catalog";
import {
  onOtherWindowCatalogChange,
  onOtherWindowUserDataChange,
} from "./window-sync";
import { syncUserDataFromDisk, type Prefs } from "./user-data";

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

  // Restore the cached provider catalog once; the pickers read names from it.
  useEffect(() => {
    void loadCatalog().catch(() => {});
  }, []);

  // The webview CSP blocks navigation, so external links ride the opener.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const anchor = (event.target as HTMLElement | null)?.closest?.("a[href]");
      const href = anchor?.getAttribute("href") ?? "";
      if (href.startsWith("https://") || href.startsWith("http://")) {
        event.preventDefault();
        openExternal(href);
      }
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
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
    track(onOtherWindowUserDataChange(() => void syncUserDataFromDisk()));
    track(onOtherWindowCatalogChange(() => void loadCatalog().catch(() => {})));
    void syncUserDataFromDisk();
    return () => {
      disposed = true;
      for (const unlisten of unlisteners) unlisten();
    };
  }, []);
};
