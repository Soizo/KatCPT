/** Date-stamp time dial: click a sidebar date stamp to open a notched time
 *  wheel. Scroll (mouse wheel / drag / arrow keys) snaps to a time detent with
 *  serrated ticks on the left rail; click the centered row or `Jump` to scroll
 *  the sidebar to that time's threads and flash a brief highlight. */

import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export type TimeDialStop = {
  /** Stable DOM key (`data-group-key`) of the target group. */
  groupKey: string;
  label: string;
};

/** Detent snapping for a vertical scroll-snap wheel with `pad` top spacer. */
export const activeDialIndex = (
  scrollTop: number,
  rowHeight: number,
  count: number,
): number =>
  Math.min(count - 1, Math.max(0, Math.round(scrollTop / rowHeight)));

const ROW_H = 28; // h-7
const VIEW_H = 140; // h-35 -> pad = (140 - 28) / 2 = 56
const PAD_H = (VIEW_H - ROW_H) / 2;
const HIGHLIGHT_MS = 1500;

const highlightTimers = new WeakMap<HTMLElement, number>();

const flashGroup = (groupEl: HTMLElement) => {
  const items = Array.from(
    groupEl.querySelectorAll<HTMLElement>('[data-slot="aui_thread-list-item"]'),
  );
  if (items.length === 0) return;
  for (const item of items) {
    if (highlightTimers.has(item)) {
      window.clearTimeout(highlightTimers.get(item));
    }
    item.removeAttribute("data-reveal-highlight");
  }
  void items[0]!.offsetWidth;
  for (const item of items) {
    item.setAttribute("data-reveal-highlight", "");
    const timer = window.setTimeout(() => {
      highlightTimers.delete(item);
      item.removeAttribute("data-reveal-highlight");
    }, HIGHLIGHT_MS);
    highlightTimers.set(item, timer);
  }
};

const tickClass = (distance: number): string => {
  switch (distance) {
    case 0:
      return "h-0.5 w-3 bg-foreground";
    case 1:
      return "w-2.5 bg-foreground/45";
    case 2:
      return "w-2 bg-foreground/25";
    default:
      return "w-1.5 bg-foreground/15";
  }
};

const TimeDialBody = ({
  currentGroupKey,
  stops,
  onClose,
}: {
  currentGroupKey: string;
  stops: readonly TimeDialStop[];
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  const foundIndex = stops.findIndex(
    (stop) => stop.groupKey === currentGroupKey,
  );
  const initialIndex = foundIndex >= 0 ? foundIndex : 0;
  const [activeStop, setActiveStop] = useState(initialIndex);
  const scrollRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = initialIndex * ROW_H;
  }, [initialIndex]);

  const scrollToStop = (index: number) => {
    const clamped = Math.min(stops.length - 1, Math.max(0, index));
    setActiveStop(clamped);
    const el = scrollRef.current;
    if (!el) return;
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    el.scrollTo({
      top: clamped * ROW_H,
      behavior: reduced ? "auto" : "smooth",
    });
  };

  const jump = (index: number) => {
    const stop = stops[index];
    if (!stop) return;
    const root = document.querySelector<HTMLElement>(
      '[data-slot="aui_thread-list-items"]',
    );
    const groupEl = root
      ? Array.from(root.querySelectorAll<HTMLElement>("[data-group-key]")).find(
          (el) => el.dataset.groupKey === stop.groupKey,
        )
      : undefined;
    if (groupEl) {
      const reduced = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      const anchor =
        groupEl.querySelector<HTMLElement>(
          '[data-slot="aui_thread-list-group-label"]',
        ) ?? groupEl;
      anchor.scrollIntoView({
        behavior: reduced ? "auto" : "smooth",
        block: "start",
      });
      flashGroup(groupEl);
    }
    onClose();
  };

  return (
    <>
      <div
        ref={scrollRef}
        tabIndex={0}
        role="listbox"
        aria-label={t("session.timeDialLabel")}
        className="h-35 snap-y snap-mandatory overflow-y-auto rounded-xl bg-muted/25 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [mask-image:linear-gradient(to_bottom,transparent_3%,black_26%,black_74%,transparent_97%)]"
        onScroll={(event) => {
          const next = activeDialIndex(
            event.currentTarget.scrollTop,
            ROW_H,
            stops.length,
          );
          if (next !== activeStop) setActiveStop(next);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            scrollToStop(activeStop + 1);
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            scrollToStop(activeStop - 1);
          } else if (event.key === "Enter") {
            event.preventDefault();
            jump(activeStop);
          }
        }}
      >
        <div className="shrink-0" style={{ height: PAD_H }} aria-hidden />
        {stops.map((stop, index) => {
          const distance = Math.abs(index - activeStop);
          const isActive = index === activeStop;
          return (
            <div
              key={`${stop.groupKey}-${index}`}
              className="flex h-7 snap-center items-center gap-2 pr-1.5 pl-2"
            >
              <span
                aria-hidden
                className={cn(
                  "shrink-0 rounded-full transition-all duration-150",
                  tickClass(distance),
                )}
              />
              <button
                type="button"
                role="option"
                aria-selected={isActive}
                className={cn(
                  "flex-1 rounded-md px-2 py-1 text-left font-mono text-xs transition-colors",
                  isActive
                    ? "bg-foreground/[0.06] font-medium text-foreground"
                    : "text-muted-foreground/55 hover:text-foreground/80",
                )}
                onClick={() => {
                  if (isActive) jump(index);
                  else scrollToStop(index);
                }}
              >
                {stop.label}
              </button>
            </div>
          );
        })}
        <div className="shrink-0" style={{ height: PAD_H }} aria-hidden />
      </div>
      <div className="flex items-center justify-end">
        <Button
          type="button"
          size="xs"
          variant="default"
          onClick={() => jump(activeStop)}
          data-slot="aui_thread-time-dial-jump"
        >
          {t("session.jumpToTime")}
        </Button>
      </div>
    </>
  );
};

export function ThreadTimeDialLabel({
  label,
  groupKey,
  stops,
}: {
  label: string;
  groupKey: string;
  stops: readonly TimeDialStop[];
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={`${label}: ${t("session.timeDialLabel")}`}
            data-slot="aui_thread-list-group-label"
            className="h-auto w-full cursor-pointer bg-transparent px-2.5 pt-3 pb-1 text-left font-mono text-xs font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:text-foreground aria-expanded:text-foreground"
          />
        }
      >
        {label}
      </PopoverTrigger>
      <PopoverContent
        side="right"
        align="start"
        sideOffset={6}
        className="w-56 gap-2 rounded-2xl p-2"
        data-slot="aui_thread-time-dial-popover"
      >
        <TimeDialBody
          currentGroupKey={groupKey}
          stops={stops}
          onClose={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  );
}
