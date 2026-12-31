/** Selection-to-quote UI for chat message prose: a floating Quote pill above
 *  (or below) the centered selection plus a Luma context menu (Quote, Copy) on
 *  selected prose. Links, images, editable fields, unselected space and inner
 *  custom context menus (session rows, Send button) keep their native or
 *  existing menus. Both entry points hand plain text to QuotePlugin. */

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
import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu";
import { computePosition, flip, offset, shift } from "@floating-ui/dom";
import { useAuiState } from "@assistant-ui/react";
import { useTranslation } from "react-i18next";
import { CopyIcon, QuoteIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  isProseSelection,
  requestQuote,
  shouldOpenQuoteMenu,
  transcriptViewport,
  visibleSelectionRect,
  type QuoteAnchorRect,
} from "./quote";

// Mirrors dropdown-menu.tsx (the compact Luma menu family also mirrored by
// thread-list.aui.tsx's THREAD_MENU_*), minus w-(--anchor-width) which would
// collapse a point-anchored context menu to zero width. Fade-only motion per
// the project's context-menu convention. Recorded in docs/ui.md.
const MENU_CONTENT_CLASS =
  "bg-popover text-popover-foreground z-50 max-h-(--available-height) w-auto min-w-40 origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-[var(--radius-surface,var(--radius-lg))] p-1.5 ring-1 ring-foreground/10 duration-100 outline-none data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0";
const MENU_ITEM_CLASS =
  "relative flex cursor-default items-center gap-2 rounded-lg px-2 py-1.5 text-sm outline-hidden select-none focus:bg-foreground/[0.06] data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

type MenuState = { text: string; x: number; y: number };
type PillState = { text: string; rect: QuoteAnchorRect };

const sameRect = (a: QuoteAnchorRect, b: QuoteAnchorRect) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

export const SelectionQuote = ({ children }: { children: ReactNode }) => {
  const { t } = useTranslation();
  const [menu, setMenu] = useState<MenuState | null>(null);
  const menuOpenRef = useRef(false);
  const [pill, setPill] = useState<PillState | null>(null);
  const [pillPos, setPillPos] = useState<{
    key: string;
    x: number;
    y: number;
  } | null>(null);
  const pillButtonRef = useRef<HTMLButtonElement | null>(null);
  const draggingRef = useRef(false);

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
    setPill(null);
  }

  // Document bubble phase runs after React's delegated root bubble handlers,
  // so event.defaultPrevented already reflects inner Radix menus (session rows,
  // Send button). Same stand-down contract as window-effects.ts's copy handler.
  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      updatePill(null);
      if (event.defaultPrevented) return;
      const target = event.target instanceof Element ? event.target : null;
      const selection = window.getSelection();
      const text = selection?.toString() ?? "";
      if (!shouldOpenQuoteMenu(target, text)) {
        setMenu(null);
        return;
      }
      event.preventDefault();
      const rangeRect =
        selection && selection.rangeCount > 0
          ? selection.getRangeAt(0).getBoundingClientRect()
          : null;
      const x = event.clientX || rangeRect?.left || 0;
      const y = event.clientY || rangeRect?.top || 0;
      setMenu({ text, x, y });
    };
    document.addEventListener("contextmenu", onContextMenu);
    return () => document.removeEventListener("contextmenu", onContextMenu);
  }, [updatePill]);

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
      // Pressing the pill itself is handled by its click, not a drag start.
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
    // Scroll does not bubble; capture phase catches the thread viewport's scroll.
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

  const positionKey = pill
    ? `${pill.text}::${pill.rect.x},${pill.rect.y},${pill.rect.width},${pill.rect.height}`
    : "";

  useLayoutEffect(() => {
    const button = pillButtonRef.current;
    if (!pill || !button) return;
    let cancelled = false;
    const rect = pill.rect;
    const key = positionKey;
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
  }, [pill, positionKey]);

  const readyPos =
    pill && pillPos && pillPos.key === positionKey ? pillPos : null;

  const menuAnchor = useMemo(
    () =>
      menu
        ? {
            getBoundingClientRect: () => ({
              x: menu.x,
              y: menu.y,
              width: 0,
              height: 0,
              top: menu.y,
              left: menu.x,
              right: menu.x,
              bottom: menu.y,
            }),
          }
        : null,
    [menu],
  );

  return (
    <>
      {children}
      {createPortal(
        <ContextMenuPrimitive.Root
          open={menu !== null}
          onOpenChange={(open) => {
            if (!open) setMenu(null);
          }}
        >
          <ContextMenuPrimitive.Portal>
            <ContextMenuPrimitive.Positioner
              anchor={menuAnchor}
              side="bottom"
              align="start"
              sideOffset={0}
              alignOffset={0}
              className="isolate z-50 outline-none"
            >
              <ContextMenuPrimitive.Popup
                data-slot="aui_app-selection-context-menu"
                className={MENU_CONTENT_CLASS}
              >
                <ContextMenuPrimitive.Item
                  data-slot="aui_app-selection-context-quote"
                  className={MENU_ITEM_CLASS}
                  onClick={() => {
                    if (menu) requestQuote(menu.text);
                  }}
                >
                  <QuoteIcon />
                  {t("contextMenu.quote")}
                </ContextMenuPrimitive.Item>
                <ContextMenuPrimitive.Item
                  data-slot="aui_app-selection-context-copy"
                  className={MENU_ITEM_CLASS}
                  onClick={() => {
                    if (!menu) return;
                    void navigator.clipboard
                      .writeText(menu.text)
                      .catch((error: unknown) => {
                        console.error("[selection-quote] copy failed", error);
                      });
                  }}
                >
                  <CopyIcon />
                  {t("action.copy")}
                </ContextMenuPrimitive.Item>
              </ContextMenuPrimitive.Popup>
            </ContextMenuPrimitive.Positioner>
          </ContextMenuPrimitive.Portal>
        </ContextMenuPrimitive.Root>,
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
              left: readyPos?.x ?? 0,
              top: readyPos?.y ?? 0,
              visibility: readyPos ? "visible" : "hidden",
            }}
            onMouseDown={(event) => {
              // Do not collapse the DOM selection or steal focus on press.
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
