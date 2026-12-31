/** Drag-to-resize handle for the chat and Preferences sidebars. Replaces
 * the stock click-to-toggle SidebarRail (hidden on the chat wrapper in
 * overrides.css and omitted in PreferencesSidebar): clicking the handle
 * never toggles, dragging resizes within [SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH]
 * holding min width below minimum until collapse, and pulling near the
 * window's left edge collapses it (re-expanding mid-drag only once back at
 * min width). Once released collapsed, only the toolbar SidebarTrigger
 * (or ⌘B) reopens it. Expanded width persists through `prefs.sidebarWidth`
 * (shared by both sidebars); runtime open state stays separate from the
 * cold-start `prefs.sidebarCollapsed` pref. */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { useSidebar } from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";
import {
  clampSidebarWidth,
  commitSidebarDrag,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  stepSidebarDrag,
  type SidebarDragPreview,
} from "./sidebar-width";
import { readPrefs, subscribeUserData, writePrefs } from "./user-data";

type ActiveDrag = {
  active: boolean;
  pointerId: number;
  startClientX: number;
  startOpen: boolean;
  startWidth: number;
  preview: SidebarDragPreview;
  el: HTMLDivElement | null;
};

/** Chat `SidebarProvider` keeps data-slot="sidebar-wrapper"; Preferences
 * overrides data-slot to "aui_preferences-page" on its provider root. */
const WRAPPER_SELECTOR =
  '[data-slot="sidebar-wrapper"], [data-slot="aui_preferences-page"]';

const IDLE_DRAG: ActiveDrag = {
  active: false,
  pointerId: -1,
  startClientX: 0,
  startOpen: true,
  startWidth: SIDEBAR_DEFAULT_WIDTH,
  preview: { open: true, cssWidth: SIDEBAR_DEFAULT_WIDTH },
  el: null,
};

export function SidebarResizeHandle() {
  const { t } = useTranslation();
  const { open, setOpen, isMobile } = useSidebar();
  const prefs = useSyncExternalStore(subscribeUserData, readPrefs);
  const committedWidth = clampSidebarWidth(prefs.sidebarWidth);

  const handleRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<ActiveDrag>(IDLE_DRAG);
  const openRef = useRef(open);
  const setOpenFnRef = useRef(setOpen);
  const restoreTimerRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    openRef.current = open;
    setOpenFnRef.current = setOpen;
  }, [open, setOpen]);

  const clearRestoreTimer = useCallback(() => {
    if (restoreTimerRef.current !== null) {
      window.clearTimeout(restoreTimerRef.current);
      restoreTimerRef.current = null;
    }
  }, []);

  const applyWidthVar = useCallback((px: number) => {
    const wrapper = handleRef.current?.closest<HTMLElement>(WRAPPER_SELECTOR);
    wrapper?.style.setProperty("--sidebar-width", `${px}px`);
  }, []);

  const setOpenNow = useCallback((next: boolean) => {
    openRef.current = next;
    setOpenFnRef.current(next);
  }, []);

  const cancelDrag = useCallback(() => {
    const drag = dragRef.current;
    if (!drag.active) return;
    const el = drag.el;
    const pointerId = drag.pointerId;
    dragRef.current = IDLE_DRAG;
    clearRestoreTimer();
    if (el && el.hasPointerCapture(pointerId)) {
      try {
        el.releasePointerCapture(pointerId);
      } catch {
        // Pointer already released by the browser.
      }
    }
    document.body.classList.remove("aui-sidebar-resizing");
    setDragging(false);
    setOpenNow(drag.startOpen);
    applyWidthVar(drag.startWidth);
  }, [applyWidthVar, clearRestoreTimer, setOpenNow]);

  useEffect(() => {
    return () => {
      cancelDrag();
      clearRestoreTimer();
      document.body.classList.remove("aui-sidebar-resizing");
    };
  }, [cancelDrag, clearRestoreTimer]);

  // Sync external committed width changes (another window, profile switch,
  // or our own commit) onto the wrapper CSS var whenever no drag is running.
  useLayoutEffect(() => {
    if (!dragRef.current.active) {
      clearRestoreTimer();
      applyWidthVar(committedWidth);
    }
  }, [committedWidth, applyWidthVar, clearRestoreTimer]);

  useEffect(() => {
    if (!dragging) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cancelDrag();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [dragging, cancelDrag]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !open || isMobile) return;
    event.preventDefault();
    event.stopPropagation();
    clearRestoreTimer();
    const startWidth = clampSidebarWidth(readPrefs().sidebarWidth);
    dragRef.current = {
      active: true,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startOpen: open,
      startWidth,
      preview: { open, cssWidth: startWidth },
      el: event.currentTarget,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Capture can fail for synthetic events; window moves still end on up.
    }
    document.body.classList.add("aui-sidebar-resizing");
    setDragging(true);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag.active || event.pointerId !== drag.pointerId) return;
    const rawWidth = drag.startWidth + (event.clientX - drag.startClientX);
    const preview = stepSidebarDrag(drag.preview.open, rawWidth);
    drag.preview = preview;
    applyWidthVar(preview.cssWidth);
    if (preview.open !== openRef.current) setOpenNow(preview.open);
  };

  const finishPointer = (pointerId: number, commit: boolean) => {
    const drag = dragRef.current;
    if (!drag.active || drag.pointerId !== pointerId) return;
    const el = drag.el;
    const preview = drag.preview;
    const startOpen = drag.startOpen;
    const startWidth = drag.startWidth;
    // Clear active flag before releasing capture so lostpointercapture is a no-op.
    dragRef.current = IDLE_DRAG;
    clearRestoreTimer();
    if (el && el.hasPointerCapture(pointerId)) {
      try {
        el.releasePointerCapture(pointerId);
      } catch {
        // Pointer already released by the browser.
      }
    }
    document.body.classList.remove("aui-sidebar-resizing");
    setDragging(false);

    if (!commit) {
      setOpenNow(startOpen);
      applyWidthVar(startWidth);
      return;
    }

    const result = commitSidebarDrag(preview, startWidth);
    setOpenNow(result.open);
    if (result.open) {
      applyWidthVar(result.width);
    } else {
      // Hold the narrow preview width through the 300ms slide-out so the
      // panel never jumps wider mid-slide, then restore the reopen width
      // (offscreen at translateX(-100%), right edge pinned at x=0).
      applyWidthVar(preview.cssWidth);
      restoreTimerRef.current = window.setTimeout(() => {
        restoreTimerRef.current = null;
        if (!dragRef.current.active && !openRef.current)
          applyWidthVar(result.width);
      }, 320);
    }
    if (result.open && result.width !== startWidth) {
      writePrefs({ ...readPrefs(), sidebarWidth: result.width });
    }
  };

  const resizeByKeyboard = (delta: number) => {
    const next = clampSidebarWidth(committedWidth + delta);
    applyWidthVar(next);
    if (next !== committedWidth)
      writePrefs({ ...readPrefs(), sidebarWidth: next });
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!open || isMobile) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      event.stopPropagation();
      const step = event.shiftKey ? 48 : 16;
      resizeByKeyboard(event.key === "ArrowRight" ? step : -step);
    }
  };

  if (isMobile) return null;
  const disabled = !open && !dragging;

  return (
    <div
      ref={handleRef}
      role="separator"
      aria-orientation="vertical"
      aria-label={t("sidebar.resize")}
      aria-valuemin={SIDEBAR_MIN_WIDTH}
      aria-valuemax={SIDEBAR_MAX_WIDTH}
      aria-valuenow={open ? committedWidth : undefined}
      aria-hidden={disabled || undefined}
      tabIndex={disabled ? -1 : 0}
      data-slot="aui_sidebar-resize-handle"
      data-dragging={dragging || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => finishPointer(event.pointerId, true)}
      onPointerCancel={(event) => finishPointer(event.pointerId, false)}
      onLostPointerCapture={(event) => finishPointer(event.pointerId, false)}
      onKeyDown={onKeyDown}
      onDoubleClick={() => {
        if (open) resizeByKeyboard(SIDEBAR_DEFAULT_WIDTH - committedWidth);
      }}
      style={
        {
          transform: "translateX(calc(var(--sidebar-width, 256px) - 6px))",
        } as CSSProperties
      }
      className={cn(
        "fixed inset-y-0 left-0 z-30 w-3 cursor-ew-resize touch-none select-none outline-none",
        "after:pointer-events-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:bg-foreground/0 after:transition-colors",
        "hover:after:bg-foreground/20 focus-visible:after:bg-foreground/30 data-[dragging]:after:bg-foreground/35 motion-reduce:after:transition-none",
        open ? "opacity-100" : "opacity-0",
        disabled && "pointer-events-none",
      )}
    />
  );
}
