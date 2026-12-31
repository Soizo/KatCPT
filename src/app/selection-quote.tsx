/** Selection and link menus for chat windows: a floating Quote pill above (or
 *  below) the centered selection, plus focus-free Luma menus (Quote/Copy for
 *  prose selections, Open Link/Copy Link for links). Native WKWebView default
 *  menus (Reload / Inspect Element) are suppressed across non-editable chat
 *  UI; native editing menus stay only in editable fields and custom Radix
 *  menus on session rows and Send keep working. Never moving DOM focus into
 *  our menu is load-bearing: WebKit drops window.getSelection() on focus
 *  changes (WebKit bug 224570). */

import {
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
  inSameMessageProse,
  isEditableTarget,
  isMessageProseTarget,
  isProseSelection,
  isQuotePillTarget,
  linkAnchorOf,
  linkMenuUrls,
  markdownLink,
  nextEnabledIndex,
  requestQuote,
  transcriptViewport,
  visibleSelectionRect,
  wordBoundsInText,
  type QuoteAnchorRect,
} from "./quote";

// Mirrors dropdown-menu.tsx's compact Luma menu family (also mirrored by
// thread-list.aui.tsx's THREAD_MENU_*). Only opacity transitions: position is
// written to transform before opacity reveals the menu, so it never animates
// in from (0, 0). Recorded in docs/ui.md.
const MENU_CONTENT_CLASS =
  "bg-popover text-popover-foreground z-50 max-h-(--available-height) w-auto min-w-40 overflow-x-hidden overflow-y-auto rounded-[var(--radius-surface,var(--radius-lg))] p-1.5 ring-1 ring-foreground/10 outline-none transition-opacity duration-100 motion-reduce:transition-none";
// Constant inline base: React skips unchanged style props on re-render, so the
// imperative transform/opacity below persist across highlight re-renders.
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
  | { kind: "quote"; text: string; x: number; y: number }
  | {
      kind: "link";
      text: string;
      copyUrl: string;
      openUrl?: string;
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

type PillState = { text: string; rect: QuoteAnchorRect };
type SavedProseSelection = { text: string; range: Range };

const sameRect = (a: QuoteAnchorRect, b: QuoteAnchorRect) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

const applyRange = (range: Range) => {
  const selection = window.getSelection();
  if (!selection) return;
  selection.removeAllRanges();
  selection.addRange(range);
};

/** Highlight the element's contents without moving DOM focus. */
const selectContents = (element: Element) => {
  const range = document.createRange();
  range.selectNodeContents(element);
  applyRange(range);
};

/** Right-click directly on an unselected word in prose: select that word via
 *  WebKit's caretRangeFromPoint and return the selected text, or null. */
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
  const [menu, setMenu] = useState<MenuState | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuOpenRef = useRef(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const [pill, setPill] = useState<PillState | null>(null);
  const [pillPos, setPillPos] = useState<{
    key: string;
    x: number;
    y: number;
  } | null>(null);
  const pillButtonRef = useRef<HTMLButtonElement | null>(null);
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

  const quoteText = useCallback((text: string) => {
    window.getSelection()?.removeAllRanges();
    requestQuote(text);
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
  useEffect(() => {
    lastProseSelectionRef.current = null;
  }, [sessionId]);

  // Document bubble phase runs after React's delegated root bubble handlers,
  // so event.defaultPrevented already reflects inner Radix menus (session rows,
  // Send button). Every non-editable target prevents native WKWebView menus.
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
      // Editable fields keep their native Cut/Copy/Paste/spelling menu.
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
          openMenu({ kind: "link", ...urls, ...point });
          return;
        }
      }

      let selection = window.getSelection();
      let text = selection?.toString() ?? "";
      // Right-clicking just outside a highlight collapses it on mousedown
      // before contextmenu fires; restore the just-selected prose range.
      const saved = lastProseSelectionRef.current;
      if (
        !text.trim() &&
        saved &&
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
        openMenu({ kind: "quote", text, ...point });
        return;
      }

      if (
        isMessageProseTarget(target) &&
        (event.clientX !== 0 || event.clientY !== 0)
      ) {
        const word = selectWordAtPoint(event.clientX, event.clientY);
        if (word) {
          menuOpenRef.current = true;
          openMenu({ kind: "quote", text: word, ...point });
          return;
        }
      }

      // Non-actionable non-editable chrome/blank space: no menu at all.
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
          run: () => quoteText(menu.text),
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
        run: () => quoteText(markdownLink(menu.text, menu.copyUrl)),
      },
    ];
  }, [menu, quoteText, t]);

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
      menuOpenRef.current = false;
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [menu, activeIndex, entries, closeMenu]);

  // Position imperatively and reveal in the same commit frame: opacity starts
  // hidden, transform is set without a transition, then opacity fades in.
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

  // Floating pill selection lifecycle and last-selection memory.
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
      lastProseSelectionRef.current = {
        text,
        range: selection.getRangeAt(0).cloneRange(),
      };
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
      lastProseSelectionRef.current = null;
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
      lastProseSelectionRef.current = null;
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
            style={MENU_BASE_STYLE}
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
              quoteText(pill.text);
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
