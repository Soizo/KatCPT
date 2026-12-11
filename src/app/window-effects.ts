/** Window-level effects shared by the chat and the preferences webviews:
 * document language/theme/fonts, the provider catalog cache, external links
 * and the cross-window store sync. Chat-runtime code stays in App. */

import { useEffect } from "react";
import { cachedLastChatAgent, currentChatAgent } from "./chat-agents";
import i18n from "./i18n";
import { handleLinkActivation } from "./external-link";
import { applyFonts } from "./fonts";
import { loadCatalog, readCatalog, refreshCatalog } from "./model-catalog";
import { actionForCombo, comboFromEvent } from "./shortcuts";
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

/** Block-level tags whose text ends a line when a selection is serialized. */
const COPY_BLOCK_TAGS = new Set([
  "p",
  "div",
  "li",
  "ul",
  "ol",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "pre",
  "blockquote",
  "table",
  "tr",
  "section",
  "article",
]);

const fragmentText = (node: Node): string => {
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue ?? "";
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const element = node as HTMLElement;
  if (element.tagName === "IMG" && element.dataset.char)
    return element.dataset.char;
  if (element.tagName === "BR") return "\n";
  const inner = [...element.childNodes].map(fragmentText).join("");
  return COPY_BLOCK_TAGS.has(element.tagName.toLowerCase())
    ? `${inner}\n`
    : inner;
};

/** The native selection text, unless the selection spans emoji images: then
 *  the cloned ranges are serialized with each image restored to its character
 *  so text/plain keeps the emoji. */
const selectionText = (selection: Selection, fallback: string): string => {
  let hasEmoji = false;
  const parts: string[] = [];
  for (let index = 0; index < selection.rangeCount; index++) {
    const fragment = selection.getRangeAt(index).cloneContents();
    if (fragment.querySelector("img[data-char]")) hasEmoji = true;
    parts.push([...fragment.childNodes].map(fragmentText).join(""));
  }
  return hasEmoji ? parts.join("").replace(/\n$/, "") : fallback;
};

export const useWindowEffects = (prefs: Prefs) => {
  useEffect(() => {
    applyDocumentPrefs(prefs);
  }, [prefs]);

  // Restore the cached provider catalog, then refresh the full models.dev list
  // in the background when it is missing or stale, so the picker offers every
  // provider rather than only the curated offline seed.
  useEffect(() => {
    void loadCatalog()
      .then(() => {
        const { fetchedAt } = readCatalog();
        const stale = Date.now() - fetchedAt > 24 * 60 * 60 * 1000;
        if (fetchedAt === 0 || stale) return refreshCatalog().catch(() => {});
      })
      .catch(() => {});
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
    // The current chat window knows its agent; Preferences falls back to the
    // last focused chat, then the launch window's stored agent.
    const newWindowAgent = () =>
      currentChatAgent() ?? cachedLastChatAgent() ?? readAgents().activeAgentId;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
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
  // text/html on the pasteboard. Emoji images carry no text of their own, so a
  // selection spanning them is rebuilt from the cloned ranges with the
  // characters restored. An empty selection (a textarea's own copy, an image)
  // is left to the native path; the composer's image/attachment paste is a
  // separate path and stays untouched.
  useEffect(() => {
    const onCopy = (event: ClipboardEvent) => {
      const selection = window.getSelection();
      const text = selection?.toString() ?? "";
      if (!selection || !text || !event.clipboardData) return;
      event.clipboardData.setData("text/plain", selectionText(selection, text));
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
    track(onOtherWindowUserDataChange(() => void syncUserDataFromDisk()));
    track(onOtherWindowSessionMetaChange(() => void refreshSessionIndex()));
    track(onOtherWindowCatalogChange(() => void loadCatalog().catch(() => {})));
    void syncUserDataFromDisk();
    return () => {
      disposed = true;
      for (const unlisten of unlisteners) unlisten();
    };
  }, []);
};
