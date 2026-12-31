/** Selection UI for chat message prose and links: a floating Quote pill above
 *  (or below) the centered selection, plus focus-free Luma menus (Quote/Copy on
 *  selected prose; Open Link/Copy Link on a link, which also selects the link
 *  text). Never moving DOM focus into the menu is load-bearing: WebKit drops
 *  window.getSelection() whenever an element takes focus, and restoring it
 *  would fight focus back. Other targets (images, fields, unselected space,
 *  sidebar session rows, Send button) keep their native or existing menus. */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { computePosition, flip, offset, shift } from "@floating-ui/dom";
import { useAuiState } from "@assistant-ui/react";
import { useTranslation } from "react-i18next";
import {
  CopyIcon,
  ExternalLinkIcon,
  QuoteIcon,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { openExternal } from "./external-link";
import {
  isProseSelection,
  linkAnchorOf,
  linkMenuUrls,
  nextEnabledIndex,
  requestQuote,
  shouldOpenQuoteMenu,
  transcriptViewport,
  visibleSelectionRect,
  type QuoteAnchorRect,
} from "./quote";

// Mirrors dropdown-menu.tsx (the compact Luma menu family also mirrored by
// thread-list.aui.tsx's THREAD_MENU_*), minus w-(--anchor-width). Only mounted
// while open, so entrance uses animate-in fade-in-0 directly. Recorded in
// docs/ui.md.
const MENU_CONTENT_CLASS =
  "bg-popover text-popover-foreground z-50 max-h-(--available-height) w-auto min-w-40 overflow-x-hidden overflow-y-auto rounded-[var(--radius-surface,var(--radius-lg))] p-1.5 ring-1 ring-foreground/10 outline-none animate-in fade-in-0 duration-100";
const MENU_ITEM_CLASS =
  "relative flex w-full cursor-default items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm outline-hidden select-none data-[highlighted]:bg-foreground/[0.06] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

type MenuState =
  | { kind: "quote"; text: string; x: number; y: number }
  | { kind: "link"; copyUrl: string; openUrl?: string; x: number; y: number };

type MenuEntry = {
  key: string;
  label: string;
  Icon: LucideIcon;
  disabled: boolean;
  run: () => void;
};

type PillState = { text: string; rect: QuoteAnchorRect };

const sameRect = (a: QuoteAnchorRect, b: QuoteAnchorRect) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/** Highlight the element's contents without moving DOM focus. */
const selectContents = (element: Element) => {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(element);
  selection.removeAllRanges();
  selection.addRange(range);
};

const copyPlainText = (text: string) => {
  void navigator.clipboard.writeText(text).catch((error: unknown) => {
    console.error("[selection-quote] copy failed", error);
  });
};

export const SelectionQuote = ({ children }: { children: ReactNode }) => {
  const { t } = useTranslation();
  const [menu, setMenu] = useState<MenuState | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuOpenRef = useRef(false);
  const [menuPos, setMenuPos] = useState<{
    key: string;
    x: number;
    y: number;
  } | null>(null);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const [pill, setPill] = useState<PillState | null>(null);
  const [pillPos, setPillPos] = useState<{
    key: string;
    x: number;
    y: number;
  } | null>(null);
  const pillButtonRef = useRef<HTMLButtonElement | null>(null);
  const draggingRef = useRef(false);

  const closeMenu = useCallback(() => {
    menuOpenRef.current = false;
    setMenu(null);
    setActiveIndex(null);
  }, []);

  const openMenu = useCallback((next: MenuState) => {
    menuOpenRef.current = true;
    setMenu(next);
    setActiveIndex(null);
  }, []);

  const updatePill = useCallback((next: PillState | null) => {
    setPill((prev) => {
      if (!next && !prev) return prev;
      if (
        next &&
        prev &&
        prev.text === next.text &&
        sameRect(prev.rect, next.rect)
      )
        return prev;
      return next;
    });
  }, []);

  useEffect(() => {
    menuOpenRef.current = menu !== null;
  }, [menu]);

  // Reset transient overlays on session switch without an effect round-trip.
  const sessionId = useAuiState(
    (s) => s.threadListItem?.remoteId ?? s.threadListItem?.id,
  );
  const [prevSessionId, setPrevSessionId] = useState(sessionId);
  if (sessionId !== prevSessionId) {
    setPrevSessionId(sessionId);
    setMenu(null);
    setActiveIndex(null);
    setPill(null);
  }

  // Document bubble phase runs after React's delegated root bubble handlers,
  // so event.defaultPrevented already reflects inner Radix menus (session rows,
  // Send button). Same stand-down contract as window-effects.ts's copy handler.
  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      updatePill(null);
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
      const selection = window.getSelection();
      const selectionRect =
        selection && selection.rangeCount > 0
          ? selection.getRangeAt(0).getBoundingClientRect()
          : null;
      const point = {
        x: event.clientX || selectionRect?.left || 0,
        y: event.clientY || selectionRect?.top || 0,
      };
      const text = selection?.toString() ?? "";

      const anchor = linkAnchorOf(target);
      if (anchor) {
        const urls = linkMenuUrls(anchor, document.baseURI);
        if (urls) {
          event.preventDefault();
          selectContents(anchor);
          openMenu({ kind: "link", ...urls, ...point });
          return;
        }
      }

      if (shouldOpenQuoteMenu(target, text)) {
        event.preventDefault();
        openMenu({ kind: "quote", text, ...point });
        return;
      }

      // Native menu proceeds on links that opted out, fields, unselected space.
      closeMenu();
    };
    document.addEventListener("contextmenu", onContextMenu);
    return () => document.removeEventListener("contextmenu", onContextMenu);
  }, [closeMenu, openMenu, updatePill]);

  const entries = useMemo<MenuEntry[]>(() => {
    if (!menu) return [];
    if (menu.kind === "quote") {
      return [
        {
          key: "quote",
          label: t("contextMenu.quote"),
          Icon: QuoteIcon,
          disabled: false,
          run: () => {
            window.getSelection()?.removeAllRanges();
            requestQuote(menu.text);
          },
        },
        {
          key: "copy",
          label: t("action.copy"),
          Icon: CopyIcon,
          disabled: false,
          run: () => copyPlainText(menu.text),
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
    ];
  }, [menu, t]);

  // Focus-free menu behavior: highlight lives in React state only, never in
  // DOM focus, so the highlighted prose or link text never collapses.
  useEffect(() => {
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
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [menu, activeIndex, entries, closeMenu]);

  const menuKey = menu ? `${menu.x},${menu.y}` : "";
  useLayoutEffect(() => {
    const element = menuRef.current;
    if (!menu || !element) return;
    let cancelled = false;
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
        if (!cancelled) setMenuPos({ key: menuKey, x, y });
      });
    };
    place();
    window.addEventListener("resize", place);
    return () => {
      cancelled = true;
      window.removeEventListener("resize", place);
    };
  }, [menu, menuKey]);

  const readyMenuPos =
    menu && menuPos && menuPos.key === menuKey ? menuPos : null;

  // Floating pill selection lifecycle.
  useEffect(() => {
    const syncSelection = () => {
      if (draggingRef.current || menuOpenRef.current) return;
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
        updatePill(null);
        return;
      }
      const text = selection.toString();
      if (
        !text.trim() ||
        !isProseSelection(selection.anchorNode, selection.focusNode)
      ) {
        updatePill(null);
        return;
      }
      const viewport = transcriptViewport();
      const bounds = viewport
        ? viewport.getBoundingClientRect()
        : {
            top: 0,
            left: 0,
            right: window.innerWidth,
            bottom: window.innerHeight,
          };
      const rect = visibleSelectionRect(
        selection.getRangeAt(0).getBoundingClientRect(),
        bounds,
      );
      if (!rect) {
        updatePill(null);
        return;
      }
      updatePill({ text, rect });
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      const target = event.target instanceof Node ? event.target : null;
      if (target && pillButtonRef.current?.contains(target)) return;
      draggingRef.current = true;
      updatePill(null);
    };
    const onPointerEnd = (event: PointerEvent) => {
      if (event.button !== 0 && event.type !== "pointercancel") return;
      const wasDragging = draggingRef.current;
      draggingRef.current = false;
      if (wasDragging) syncSelection();
    };
    const onSelectionChange = () => {
      if (!draggingRef.current) syncSelection();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") updatePill(null);
    };
    const onScroll = () => updatePill(null);
    const onBlur = () => {
      draggingRef.current = false;
      updatePill(null);
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("pointerup", onPointerEnd);
    document.addEventListener("pointercancel", onPointerEnd);
    document.addEventListener("selectionchange", onSelectionChange);
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("pointerup", onPointerEnd);
      document.removeEventListener("pointercancel", onPointerEnd);
      document.removeEventListener("selectionchange", onSelectionChange);
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [updatePill]);

  const pillKey = pill
    ? `${pill.text}::${pill.rect.x},${pill.rect.y},${pill.rect.width},${pill.rect.height}`
    : "";

  useLayoutEffect(() => {
    const button = pillButtonRef.current;
    if (!pill || !button) return;
    let cancelled = false;
    const rect = pill.rect;
    const key = pillKey;
    const anchor = { getBoundingClientRect: () => rect };
    const boundary = transcriptViewport() ?? undefined;
    const place = () => {
      void computePosition(anchor, button, {
        strategy: "fixed",
        placement: "top",
        middleware: [
          offset(8),
          flip({ fallbackPlacements: ["bottom"], padding: 8, boundary }),
          shift({ padding: 8, boundary }),
        ],
      }).then(({ x, y }) => {
        if (!cancelled) setPillPos({ key, x, y });
      });
    };
    place();
    window.addEventListener("resize", place);
    return () => {
      cancelled = true;
      window.removeEventListener("resize", place);
    };
  }, [pill, pillKey]);

  const readyPillPos =
    pill && pillPos && pillPos.key === pillKey ? pillPos : null;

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
            style={{
              position: "fixed",
              left: readyMenuPos?.x ?? 0,
              top: readyMenuPos?.y ?? 0,
              visibility: readyMenuPos ? "visible" : "hidden",
            }}
            onMouseDown={(event) => {
              // Never move DOM focus onto the menu or its buttons.
              event.preventDefault();
            }}
            onMouseLeave={() => setActiveIndex(null)}
          >
            {entries.map((entry, index) => {
              const { Icon } = entry;
              return (
                <button
                  key={entry.key}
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
              );
            })}
          </div>,
          document.body,
        )}
      {pill &&
        createPortal(
          <Button
            ref={pillButtonRef}
            type="button"
            variant="outline"
            size="sm"
            data-slot="aui_app-selection-quote"
            className="rounded-full shadow-lg transition-none dark:bg-popover"
            style={{
              position: "fixed",
              left: readyPillPos?.x ?? 0,
              top: readyPillPos?.y ?? 0,
              visibility: readyPillPos ? "visible" : "hidden",
            }}
            onMouseDown={(event) => {
              event.preventDefault();
            }}
            onClick={() => {
              setPill(null);
              window.getSelection()?.removeAllRanges();
              requestQuote(pill.text);
            }}
          >
            <QuoteIcon />
            {t("contextMenu.quote")}
          </Button>,
          document.body,
        )}
    </>
  );
};
