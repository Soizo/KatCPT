/** Primary Send button with right-click-only options: no chevron triangle,
 *  no left-click menu, no hover/long-press menu. Right-clicking Send opens a
 *  vertical column of floating capsule bubbles above the Send button (one
 *  compact pill per option) in Luma tokens. Menu never moves DOM focus, opens
 *  and closes with no animation, and disappears on pick, outside press, scroll,
 *  window blur or Escape. */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FC,
} from "react";
import { createPortal } from "react-dom";
import { computePosition, flip, offset, shift } from "@floating-ui/dom";
import { ComposerPrimitive, useAui, useAuiState } from "@assistant-ui/react";
import { useTranslation } from "react-i18next";
import { ArrowUpIcon, RotateCwFadingClockIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TooltipIconButton } from "@/components/assistant-ui/elements/tooltip-icon-button";
import { sendOnceWithoutHistory } from "./send-without-history";

const MENU_BASE_STYLE: CSSProperties = {
  position: "fixed",
  left: 0,
  top: 0,
  opacity: 0,
  transform: "translate(0px, 0px)",
};

export const SendMenuButton: FC<{ sendLabel: string }> = ({ sendLabel }) => {
  const { t } = useTranslation();
  const aui = useAui();
  const canSend = useAuiState((s) => s.composer.canSend);
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(false);
  const menuVisible = open && canSend;
  const wrapperRef = useRef<HTMLSpanElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const closeMenu = useCallback(() => {
    setOpen(false);
    setHighlighted(false);
  }, []);

  const openMenu = useCallback(() => {
    setOpen(true);
    setHighlighted(false);
  }, []);

  const runOption = useCallback(() => {
    if (!canSend) return;
    closeMenu();
    sendOnceWithoutHistory(aui.composer);
  }, [aui, canSend, closeMenu]);

  const onContextMenu = (event: React.MouseEvent) => {
    if (!canSend) {
      closeMenu();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    openMenu();
  };

  // Dismiss on outside press, right-click elsewhere, Escape, scroll or blur.
  useEffect(() => {
    if (!menuVisible) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Node ? event.target : null;
      if (target && menuRef.current?.contains(target)) return;
      closeMenu();
    };
    const onDocumentContextMenu = (event: MouseEvent) => {
      const target = event.target instanceof Node ? event.target : null;
      if (target && menuRef.current?.contains(target)) {
        event.preventDefault();
        return;
      }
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
        setHighlighted(true);
        return;
      }
      if (event.key === "Enter" && highlighted) {
        event.preventDefault();
        event.stopPropagation();
        runOption();
      }
    };
    const onScroll = () => closeMenu();
    const onBlur = () => closeMenu();

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("contextmenu", onDocumentContextMenu);
    window.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("contextmenu", onDocumentContextMenu);
      window.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [menuVisible, highlighted, closeMenu, runOption]);

  useLayoutEffect(() => {
    const anchor = wrapperRef.current;
    const element = menuRef.current;
    if (!menuVisible || !anchor || !element) return;
    let cancelled = false;
    const place = () => {
      void computePosition(anchor, element, {
        strategy: "fixed",
        placement: "top-end",
        middleware: [offset(8), flip({ padding: 8 }), shift({ padding: 8 })],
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
  }, [menuVisible]);

  return (
    <>
      <span
        ref={wrapperRef}
        className="inline-flex"
        data-slot="aui_composer-send-wrapper"
        onContextMenu={onContextMenu}
      >
        <ComposerPrimitive.Send
          render={
            <TooltipIconButton
              tooltip={sendLabel}
              side="bottom"
              type="button"
              variant="default"
              size="icon"
              className="aui-composer-send size-7 rounded-full"
              aria-label={sendLabel}
            />
          }
        >
          <ArrowUpIcon className="aui-composer-send-icon size-4" />
        </ComposerPrimitive.Send>
      </span>
      {menuVisible &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            data-slot="aui_composer-send-menu"
            className="flex flex-col items-end gap-2 transition-none outline-none"
            style={MENU_BASE_STYLE}
            onMouseDown={(event) => event.preventDefault()}
          >
            <Button
              type="button"
              role="menuitem"
              tabIndex={-1}
              variant="default"
              size="sm"
              data-slot="aui_composer-send-without-history"
              data-highlighted={highlighted ? "" : undefined}
              className="rounded-full px-3 text-xs shadow-md transition-none data-[highlighted]:ring-2 data-[highlighted]:ring-foreground/25"
              onMouseEnter={() => setHighlighted(true)}
              onMouseLeave={() => setHighlighted(false)}
              onClick={runOption}
            >
              <RotateCwFadingClockIcon className="size-3.5" />
              {t("composer.sendWithoutHistory")}
            </Button>
          </div>,
          document.body,
        )}
    </>
  );
};
