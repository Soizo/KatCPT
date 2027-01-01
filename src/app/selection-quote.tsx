/** Focus-free Luma context menus for chat windows: Copy/Quote for prose
 *  selections and Open Link/Copy Link/Copy/Quote for links. Quote actions call
 *  assistant-ui's official `aui.thread.composer().setQuote` (structured
 *  QuoteInfo, never draft text); the floating selection button is the official
 *  SelectionToolbarPrimitive rendered in thread.aui.tsx. Native WKWebView
 *  default menus (Reload / Inspect Element) are suppressed across non-editable
 *  chat UI; native editing menus stay in editable fields and Radix menus on
 *  session rows and Send keep working. Menus never call `.focus()` because
 *  WebKit drops window.getSelection() on focus changes (WebKit bug 224570). */

import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { computePosition, flip, offset, shift } from "@floating-ui/dom";
import { useAui, useAuiState } from "@assistant-ui/react";
import { useTranslation } from "react-i18next";
import {
  CopyIcon,
  ExternalLinkIcon,
  QuoteIcon,
  type LucideIcon,
} from "lucide-react";
import { openExternal } from "./external-link";
import {
  focusComposerSoon,
  inSameMessageProse,
  isEditableTarget,
  isMessageProseTarget,
  isProseSelection,
  isQuotePillTarget,
  linkAnchorOf,
  linkMenuUrls,
  markdownLink,
  messageIdOfNode,
  nextEnabledIndex,
  wordBoundsInText,
} from "./quote";
import { writeQuote } from "./quote-target";

// Mirrors dropdown-menu.tsx's compact Luma menu family. Only opacity
// transitions: position is written to transform before opacity reveals the
// menu, so it never flies in from (0, 0). Recorded in docs/ui.md.
const MENU_CONTENT_CLASS =
  "bg-popover text-popover-foreground z-50 max-h-(--available-height) w-auto min-w-40 overflow-x-hidden overflow-y-auto rounded-[var(--radius-surface,var(--radius-lg))] p-1.5 ring-1 ring-foreground/10 outline-none transition-opacity duration-100 motion-reduce:transition-none";
// Constant inline base: React skips unchanged style props on re-render, so the
// imperative transform/opacity persist across highlight re-renders.
const MENU_BASE_STYLE: CSSProperties = {
  position: "fixed",
  left: 0,
  top: 0,
  opacity: 0,
  transform: "translate(0px, 0px)",
};
const MENU_ITEM_CLASS =
  "relative flex w-full cursor-default items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm outline-hidden select-none data-[highlighted]:bg-foreground/[0.06] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

type MenuState =
  | {
      kind: "quote";
      text: string;
      messageId: string;
      x: number;
      y: number;
    }
  | {
      kind: "link";
      text: string;
      copyUrl: string;
      openUrl?: string;
      messageId: string;
      x: number;
      y: number;
    };

type MenuEntry = {
  key: string;
  label: string;
  Icon: LucideIcon;
  disabled: boolean;
  run: () => void;
};

type SavedProseSelection = { text: string; range: Range };

const applyRange = (range: Range) => {
  const selection = window.getSelection();
  if (!selection) return;
  selection.removeAllRanges();
  selection.addRange(range);
};

const selectContents = (element: Element) => {
  const range = document.createRange();
  range.selectNodeContents(element);
  applyRange(range);
};

const selectWordAtPoint = (x: number, y: number): string | null => {
  const doc = document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  const hit = doc.caretRangeFromPoint?.(x, y);
  if (!hit || hit.startContainer.nodeType !== Node.TEXT_NODE) return null;
  const node = hit.startContainer as Text;
  if (!isMessageProseTarget(node.parentElement)) return null;
  const bounds = wordBoundsInText(node.data, hit.startOffset);
  if (!bounds) return null;
  const range = document.createRange();
  range.setStart(node, bounds.start);
  range.setEnd(node, bounds.end);
  applyRange(range);
  return node.data.slice(bounds.start, bounds.end);
};

const copyPlainText = (text: string) => {
  void navigator.clipboard.writeText(text).catch((error: unknown) => {
    console.error("[selection-quote] copy failed", error);
  });
};

export const SelectionQuote = ({ children }: { children: ReactNode }) => {
  const { t } = useTranslation();
  const aui = useAui();
  const [menu, setMenu] = useState<MenuState | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuOpenRef = useRef(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const draggingRef = useRef(false);
  const lastProseSelectionRef = useRef<SavedProseSelection | null>(null);

  const closeMenu = useCallback(() => {
    setMenu(null);
    setActiveIndex(null);
  }, []);

  const openMenu = useCallback((next: MenuState) => {
    setMenu(next);
    setActiveIndex(null);
  }, []);

  const quoteText = useCallback(
    (text: string, messageId: string) => {
      if (!text.trim()) return;
      const target = writeQuote({
        text,
        messageId,
        setThreadQuote: (quote) => aui.thread.composer().setQuote(quote),
      });
      window.getSelection()?.removeAllRanges();
      focusComposerSoon(target);
    },
    [aui],
  );

  useEffect(() => {
    menuOpenRef.current = menu !== null;
    if (menu) document.documentElement.dataset.selectionMenuOpen = "true";
    else delete document.documentElement.dataset.selectionMenuOpen;
    return () => {
      delete document.documentElement.dataset.selectionMenuOpen;
    };
  }, [menu]);

  // Reset transient menu state on session switch.
  const sessionId = useAuiState(
    (s) => s.threadListItem?.remoteId ?? s.threadListItem?.id,
  );
  const [prevSessionId, setPrevSessionId] = useState(sessionId);
  if (sessionId !== prevSessionId) {
    setPrevSessionId(sessionId);
    setMenu(null);
    setActiveIndex(null);
  }
  useEffect(() => {
    lastProseSelectionRef.current = null;
  }, [sessionId]);

  // Track recent prose selection for right-click collapse recovery.
  useEffect(() => {
    const syncLastSelection = () => {
      if (draggingRef.current || menuOpenRef.current) return;
      const selection = window.getSelection();
      if (
        !selection ||
        selection.isCollapsed ||
        selection.rangeCount === 0 ||
        !isProseSelection(selection.anchorNode, selection.focusNode)
      )
        return;
      const text = selection.toString();
      if (text.trim())
        lastProseSelectionRef.current = {
          text,
          range: selection.getRangeAt(0).cloneRange(),
        };
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      draggingRef.current = true;
      lastProseSelectionRef.current = null;
    };
    const onPointerEnd = (event: PointerEvent) => {
      if (event.button !== 0 && event.type !== "pointercancel") return;
      draggingRef.current = false;
    };
    const onBlur = () => {
      draggingRef.current = false;
      lastProseSelectionRef.current = null;
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointerup", onPointerEnd, true);
    document.addEventListener("pointercancel", onPointerEnd, true);
    document.addEventListener("selectionchange", syncLastSelection);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointerup", onPointerEnd, true);
      document.removeEventListener("pointercancel", onPointerEnd, true);
      document.removeEventListener("selectionchange", syncLastSelection);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  // Document bubble phase runs after React's delegated root bubble handlers,
  // so event.defaultPrevented already reflects inner Radix menus (session rows,
  // Send button). Every non-editable target prevents native WKWebView menus.
  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      if (menuRef.current?.contains(event.target as Node)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.defaultPrevented) {
        closeMenu();
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      if (isEditableTarget(target)) {
        closeMenu();
        return;
      }

      // Never leak WKWebView's default Reload / Inspect Element menu.
      event.preventDefault();

      const selectionBefore = window.getSelection();
      const selectionRect =
        selectionBefore && selectionBefore.rangeCount > 0
          ? selectionBefore.getRangeAt(0).getBoundingClientRect()
          : null;
      const targetRect = target?.getBoundingClientRect() ?? null;
      const point = {
        x: event.clientX || selectionRect?.left || targetRect?.left || 0,
        y: event.clientY || selectionRect?.top || targetRect?.top || 0,
      };

      const anchor = linkAnchorOf(target);
      if (anchor) {
        const urls = linkMenuUrls(anchor, document.baseURI);
        if (urls) {
          menuOpenRef.current = true;
          selectContents(anchor);
          openMenu({
            kind: "link",
            ...urls,
            messageId: messageIdOfNode(anchor),
            ...point,
          });
          return;
        }
      }

      let selection = window.getSelection();
      let text = selection?.toString() ?? "";
      const saved = lastProseSelectionRef.current;
      if (
        !text.trim() &&
        saved &&
        (event.clientX !== 0 || event.clientY !== 0) &&
        (inSameMessageProse(target, saved.range.startContainer) ||
          (isQuotePillTarget(target) &&
            saved.range.startContainer.isConnected)) &&
        saved.range.startContainer.isConnected &&
        saved.range.endContainer.isConnected
      ) {
        applyRange(saved.range.cloneRange());
        selection = window.getSelection();
        text = saved.text;
      }

      if (
        text.trim() &&
        selection &&
        isProseSelection(selection.anchorNode, selection.focusNode) &&
        (isMessageProseTarget(target) || isQuotePillTarget(target))
      ) {
        menuOpenRef.current = true;
        openMenu({
          kind: "quote",
          text,
          messageId: messageIdOfNode(selection.anchorNode),
          ...point,
        });
        return;
      }

      if (
        isMessageProseTarget(target) &&
        (event.clientX !== 0 || event.clientY !== 0)
      ) {
        const word = selectWordAtPoint(event.clientX, event.clientY);
        if (word) {
          menuOpenRef.current = true;
          openMenu({
            kind: "quote",
            text: word,
            messageId: messageIdOfNode(target),
            ...point,
          });
          return;
        }
      }

      closeMenu();
    };
    document.addEventListener("contextmenu", onContextMenu);
    return () => document.removeEventListener("contextmenu", onContextMenu);
  }, [closeMenu, openMenu]);

  const entries = useMemo<MenuEntry[]>(() => {
    if (!menu) return [];
    if (menu.kind === "quote") {
      return [
        {
          key: "copy",
          label: t("action.copy"),
          Icon: CopyIcon,
          disabled: false,
          run: () => copyPlainText(menu.text),
        },
        {
          key: "quote",
          label: t("contextMenu.quote"),
          Icon: QuoteIcon,
          disabled: false,
          run: () => quoteText(menu.text, menu.messageId),
        },
      ];
    }
    return [
      {
        key: "open-link",
        label: t("contextMenu.openLink"),
        Icon: ExternalLinkIcon,
        disabled: !menu.openUrl,
        run: () => {
          if (menu.openUrl) openExternal(menu.openUrl);
        },
      },
      {
        key: "copy-link",
        label: t("contextMenu.copyLink"),
        Icon: CopyIcon,
        disabled: false,
        run: () => copyPlainText(menu.copyUrl),
      },
      {
        key: "copy",
        label: t("action.copy"),
        Icon: CopyIcon,
        disabled: false,
        run: () => copyPlainText(menu.text),
      },
      {
        key: "quote",
        label: t("contextMenu.quote"),
        Icon: QuoteIcon,
        disabled: false,
        run: () =>
          quoteText(markdownLink(menu.text, menu.copyUrl), menu.messageId),
      },
    ];
  }, [menu, quoteText, t]);

  // Focus-free menu behavior: highlight lives in React state only, never in
  // DOM focus, so the highlighted prose or link text never collapses.
  useEffect(() => {
    menuOpenRef.current = menu !== null;
    if (!menu) return;
    const disabled = entries.map((entry) => entry.disabled);

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Node ? event.target : null;
      if (target && menuRef.current?.contains(target)) return;
      closeMenu();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeMenu();
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        const next = nextEnabledIndex(
          disabled,
          activeIndex,
          event.key === "ArrowDown" ? 1 : -1,
        );
        if (next !== null) setActiveIndex(next);
        return;
      }
      if (event.key === "Enter" && activeIndex !== null) {
        const entry = entries[activeIndex];
        if (!entry || entry.disabled) return;
        event.preventDefault();
        event.stopPropagation();
        entry.run();
        closeMenu();
        return;
      }
      if (event.key === "Tab") closeMenu();
    };
    const onScroll = () => closeMenu();
    const onBlur = () => closeMenu();

    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("blur", onBlur);
    return () => {
      menuOpenRef.current = false;
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [menu, activeIndex, entries, closeMenu]);

  useLayoutEffect(() => {
    const element = menuRef.current;
    if (!menu || !element) return;
    let cancelled = false;
    element.style.opacity = "0";
    const point = { x: menu.x, y: menu.y };
    const anchor = {
      getBoundingClientRect: () => ({
        x: point.x,
        y: point.y,
        width: 0,
        height: 0,
        top: point.y,
        left: point.x,
        right: point.x,
        bottom: point.y,
      }),
    };
    const place = () => {
      void computePosition(anchor, element, {
        strategy: "fixed",
        placement: "bottom-start",
        middleware: [offset(0), flip({ padding: 8 }), shift({ padding: 8 })],
      }).then(({ x, y }) => {
        if (cancelled) return;
        element.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
        element.style.opacity = "1";
      });
    };
    place();
    window.addEventListener("resize", place);
    return () => {
      cancelled = true;
      window.removeEventListener("resize", place);
    };
  }, [menu]);

  return (
    <>
      {children}
      {menu &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            data-slot="aui_app-selection-context-menu"
            className={MENU_CONTENT_CLASS}
            style={MENU_BASE_STYLE}
            onMouseDown={(event) => {
              event.preventDefault();
            }}
            onMouseLeave={() => setActiveIndex(null)}
          >
            {entries.map((entry, index) => {
              const { Icon } = entry;
              return (
                <Fragment key={entry.key}>
                  {entry.key === "quote" && (
                    <div
                      role="separator"
                      data-slot="aui_app-selection-context-separator"
                      className="bg-border/50 mx-1 my-1 h-px"
                    />
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    disabled={entry.disabled}
                    data-slot={`aui_app-selection-context-${entry.key}`}
                    data-highlighted={activeIndex === index ? "" : undefined}
                    className={MENU_ITEM_CLASS}
                    onMouseEnter={() => {
                      if (!entry.disabled) setActiveIndex(index);
                    }}
                    onClick={() => {
                      entry.run();
                      closeMenu();
                    }}
                  >
                    <Icon />
                    {entry.label}
                  </button>
                </Fragment>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
};
