"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { PreviewCard } from "@base-ui/react/preview-card";
import { cn } from "@/lib/utils";
import { floating } from "./surfaces";
import { clamp } from "../utils/range";

export interface ConversationMapEntry {
  id: string;
  title: string;
  preview?: string;
}

const TICK = '[data-slot="conversation-map-tick"]';

/** The resting pitch of a tick, matching its `max-h-3.5` cap. The window is
 * sized in whole ticks so a scrollable rail never renders a sub-pixel tick. */
const TICK_PITCH = 14;

/** Wheel pixels that shift the window by one tick: a standard 100px notch
 * slides about three entries, the way the thread itself does. */
const WHEEL_NOTCH = 100 / 3;

/** How many ticks the rail shows when its read area is `capHeight` pixels. */
export const windowCapacity = (capHeight: number) =>
  Math.max(1, Math.floor(capHeight / TICK_PITCH));

/** The window start after wheeling `steps` ticks, clamped to `total` entries. */
export const stepWindow = (
  offset: number,
  steps: number,
  capacity: number,
  total: number,
) => clamp(offset + steps, 0, Math.max(0, total - capacity));

/** The nearest window start that keeps `index` on the rail, unmoved while it
 * is. An index outside the window slides it to the window's edge, never
 * re-centers it, so reading the thread nudges the rail instead of yanking it;
 * an entry list that shrank is clamped back inside as well. */
export const followWindow = (
  offset: number,
  index: number,
  capacity: number,
  total: number,
) => {
  const base = stepWindow(offset, 0, capacity, total);
  if (index < 0 || total <= capacity) return base;
  if (index < base) return stepWindow(base, index - base, capacity, total);
  if (index >= base + capacity)
    return stepWindow(base, index - base - capacity + 1, capacity, total);
  return base;
};

export function ConversationMap({
  entries,
  activeId,
  visibleIds,
  onSelect,
  side = "right",
  className,
  onKeyDown,
  ...props
}: Omit<ComponentProps<"nav">, "children" | "onSelect"> & {
  entries: readonly ConversationMapEntry[];
  activeId?: string | undefined;
  visibleIds?: readonly string[] | undefined;
  onSelect?: ((id: string) => void) | undefined;
  side?: "left" | "right";
}) {
  const { t } = useTranslation();
  const railRef = useRef<HTMLElement>(null);
  const [handle] = useState(() =>
    PreviewCard.createHandle<ConversationMapEntry>(),
  );
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const [railHeight, setRailHeight] = useState(0);
  const [offset, setOffset] = useState(0);
  const offsetRef = useRef(offset);
  offsetRef.current = offset;
  const wheelAccRef = useRef(0);
  const focusPendingRef = useRef<number | null>(null);

  const inView = new Set(visibleIds);
  const total = entries.length;
  const activeIndex = entries.findIndex((entry) => entry.id === activeId);

  // A thread only ever scrolls half the viewport at once, so the rail reads
  // at the same scale: the window fills that half at the tick's resting pitch.
  // Until the rail is measured, the whole list is the window.
  const capacity =
    railHeight > 0 ? windowCapacity(Math.floor(railHeight / 2)) : total;
  const windowed = total > capacity;
  const start = windowed ? stepWindow(offset, 0, capacity, total) : 0;
  const shown = windowed ? entries.slice(start, start + capacity) : entries;

  const tabbableIndex = shown.length
    ? clamp(
        focusedIndex ?? Math.max(0, activeIndex),
        start,
        start + shown.length - 1,
      )
    : -1;

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const height = entry?.contentRect.height ?? rail.clientHeight;
      setRailHeight((previous) =>
        previous === height ? previous : Math.round(height),
      );
    });
    observer.observe(rail);
    return () => observer.disconnect();
  }, []);

  // The tick being read stays on the rail: when the thread scrolls past the
  // window, the window follows to the nearest edge.
  useEffect(() => {
    setOffset((previous) => followWindow(previous, activeIndex, capacity, total));
  }, [activeIndex, capacity, total]);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail || !windowed) return undefined;
    wheelAccRef.current = 0;

    const onWheel = (event: WheelEvent) => {
      // Consume the gesture: this rail has no scrollbar, the window of ticks
      // slides under the pointer instead of moving the thread behind it.
      event.preventDefault();
      let acc = wheelAccRef.current;
      if (acc !== 0 && Math.sign(acc) !== Math.sign(event.deltaY)) acc = 0;
      acc += event.deltaY / WHEEL_NOTCH;
      const steps = Math.trunc(acc);
      wheelAccRef.current = acc - steps;
      if (steps === 0) return;

      const next = stepWindow(offsetRef.current, steps, capacity, total);
      if (next === offsetRef.current) {
        // At an end, drop the built-up travel so reversing feels immediate.
        wheelAccRef.current = 0;
        return;
      }
      setOffset(next);
    };

    rail.addEventListener("wheel", onWheel, { passive: false });
    return () => rail.removeEventListener("wheel", onWheel);
  }, [windowed, capacity, total]);

  // A window shift from the keyboard happens in a state update, so the focus
  // rides an effect onto the tick the re-render placed at that entry.
  useEffect(() => {
    const target = focusPendingRef.current;
    if (target === null) return;
    focusPendingRef.current = null;
    const ticks = railRef.current?.querySelectorAll<HTMLElement>(TICK);
    if (!ticks?.length) return;
    ticks[clamp(target - start, 0, ticks.length - 1)]?.focus();
  }, [offset, start]);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      onKeyDown?.(event);
      if (event.defaultPrevented) return;

      const ticks = railRef.current?.querySelectorAll<HTMLElement>(TICK);
      if (!ticks?.length) return;

      const current = Array.prototype.indexOf.call(ticks, event.target);
      if (current === -1) return;

      // Home and End name absolute entries, so they jump the window with them;
      // the arrows walk one tick and pull the window along at the edges.
      const relative = {
        ArrowUp: current - 1,
        ArrowDown: current + 1,
        Home: -start,
        End: total - 1 - start,
      }[event.key];
      if (relative === undefined) return;

      event.preventDefault();
      const target = clamp(start + relative, 0, total - 1);
      const next = followWindow(offsetRef.current, target, capacity, total);
      if (next === offsetRef.current) {
        ticks[clamp(relative, 0, ticks.length - 1)]?.focus();
        return;
      }
      focusPendingRef.current = target;
      setOffset(next);
    },
    [onKeyDown, start, total, capacity],
  );

  return (
    <nav
      data-slot="conversation-map"
      ref={railRef}
      aria-label={t("conversationMap.aria")}
      onKeyDown={handleKeyDown}
      className={cn(
        "group/rail flex h-full w-6 flex-col justify-center",
        className,
      )}
      {...props}
    >
      {shown.map((entry, step) => {
        const index = start + step;
        const current = index === activeIndex;
        const onScreen = current || inView.has(entry.id);
        return (
          <PreviewCard.Trigger
            key={entry.id}
            handle={handle}
            payload={entry}
            delay={120}
            closeDelay={80}
            render={<button type="button" />}
            data-slot="conversation-map-tick"
            data-active={current ? "" : undefined}
            data-in-view={onScreen ? "" : undefined}
            aria-label={entry.title}
            aria-current={current ? "true" : undefined}
            tabIndex={index === tabbableIndex ? 0 : -1}
            onFocus={() => setFocusedIndex(index)}
            onClick={onSelect ? () => onSelect(entry.id) : undefined}
            // The cap keeps a short thread packed instead of spread over the
            // whole gutter; a long one is windowed to this pitch, so a tick
            // in view is always a full 14px.
            className="group flex max-h-3.5 min-h-0 flex-1 items-center outline-none"
          >
            {/* At rest every tick is the same short length and only weight and
                depth separate the tiers. Pointing at the rail grows them out by
                tier, and the one actually under the pointer reaches full length
                so the rail says which turn the card belongs to. */}
            <span
              className={cn(
                "w-3 rounded-full transition-[width,height,background-color] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none",
                current
                  ? "bg-foreground/90 h-[3px] group-focus-within/rail:w-6 group-hover/rail:w-6"
                  : cn(
                      "group-hover:bg-foreground/70 group-focus-visible:bg-foreground/70 h-0.5",
                      "group-hover:w-6! group-focus-visible:w-6!",
                      onScreen
                        ? "bg-foreground/50 group-focus-within/rail:w-[18px] group-hover/rail:w-[18px]"
                        : "bg-foreground/15",
                    ),
              )}
            />
          </PreviewCard.Trigger>
        );
      })}

      <PreviewCard.Root handle={handle}>
        {({ payload }) => (
          <PreviewCard.Portal>
            <PreviewCard.Positioner side={side} sideOffset={10}>
              <PreviewCard.Popup
                className={cn(
                  floating,
                  "z-50 w-60 origin-(--transform-origin) rounded-2xl p-3.5 outline-none",
                  "transition-[opacity,scale] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none",
                  "data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0",
                  "data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0",
                )}
              >
                <p className="line-clamp-2 text-[13px] leading-snug font-medium">
                  {payload?.title ? payload.title : null}
                </p>
                {payload?.preview && (
                  <p className="text-muted-foreground mt-1 line-clamp-3 text-[13px] leading-relaxed">
                    {payload.preview}
                  </p>
                )}
              </PreviewCard.Popup>
            </PreviewCard.Positioner>
          </PreviewCard.Portal>
        )}
      </PreviewCard.Root>
    </nav>
  );
}
