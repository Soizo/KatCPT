"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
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

/** The resting height of a tick, matching the unwindowed rail's `max-h-3.5`
 * cap. A windowed tick's cell is always this tall; the taper only ever
 * shrinks the tick within it, never grows it past it. */
const TICK_PITCH = 14;

/** Wheel pixels that shift the window by one tick: a standard 100px notch
 * slides about three entries, the way the thread itself does. */
const WHEEL_NOTCH = 100 / 3;

/** How wide, in ticks, the shrink zone is at each end of the visible band —
 * also how far past the band the draw range reaches before giving up. */
const TAPER_EDGE = 2;

/** The smallest height a tick still keeps inside the band's edge zone. */
const TAPER_FLOOR = 0.25;

/** How much of the remaining distance the displayed offset travels per
 * animation frame while it chases the target. */
const EASE_FACTOR = 0.25;

/** Within this many ticks of the target the ease snaps home and the frame
 * loop stops. */
const EASE_SNAP = 0.01;

/** After a session switch the window jumps to the new thread's reading spot
 * instead of sliding over from the old one. The snap holds for this long so the
 * scroll-restore's settle scrolls (which re-measure the active tick a few frames
 * later) land instantly too; live scrolling afterwards eases as usual. */
const SWITCH_SNAP_MS = 300;

/** How many ticks the rail shows when its read area is `capHeight` pixels. */
export const windowCapacity = (capHeight: number) =>
  Math.max(1, Math.floor(capHeight / TICK_PITCH));

/** The window start after wheeling `steps` ticks, clamped to `total` entries.
 * The offset may be fractional; only the window ends are whole numbers. */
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

/**
 * The height scale for the tick whose centre sits at band position `p`
 * against the window `offset … offset + capacity`: 1 through the middle,
 * eased down across the last `edge` ticks before each end, floored at
 * `TAPER_FLOOR` just inside the edge, and 0 past it. The band ends thus
 * taper out instead of slicing at a hard edge; ticks the wheel slides past
 * shrink continuously, so a fractional offset never shows a cut.
 */
export const taperScale = (
  p: number,
  offset: number,
  capacity: number,
  edge: number,
) => {
  const d = Math.min(p - offset, offset + capacity - p);
  if (d <= 0) return 0;
  if (d >= edge) return 1;
  return Math.max(TAPER_FLOOR, (d / edge) ** 0.8);
};

/** The next displayed offset as it chases `target`: it travels a fixed share
 * of the remaining distance, snapping exactly home once the rest is past
 * notice. */
export const easeOffset = (offset: number, target: number) => {
  const diff = target - offset;
  if (Math.abs(diff) < EASE_SNAP) return target;
  return offset + diff * EASE_FACTOR;
};

const prefersReducedMotion = () =>
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

export function ConversationMap({
  entries,
  activeId,
  visibleIds,
  onSelect,
  side = "right",
  className,
  onKeyDown,
  sessionId,
  loading = false,
  ...props
}: Omit<ComponentProps<"nav">, "children" | "onSelect"> & {
  entries: readonly ConversationMapEntry[];
  activeId?: string | undefined;
  visibleIds?: readonly string[] | undefined;
  onSelect?: ((id: string) => void) | undefined;
  side?: "left" | "right";
  /** The displayed session; a change snaps the window instead of easing. */
  sessionId?: string | undefined;
  /** Whether the session's history is still loading; snapping holds through it. */
  loading?: boolean;
}) {
  const { t } = useTranslation();
  const railRef = useRef<HTMLElement>(null);
  const [handle] = useState(() =>
    PreviewCard.createHandle<ConversationMapEntry>(),
  );
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const [railHeight, setRailHeight] = useState(0);

  // The window start as drawn, fractional while it slides. The wheel, the
  // keyboard and the auto-follow all name a target; a frame loop eases the
  // display toward it, the way crown inertia carries a list.
  const [offset, setOffset] = useState(0);
  const offsetRef = useRef(0);
  const targetRef = useRef(0);
  const frameRef = useRef<number | null>(null);
  const wheelAccRef = useRef(0);
  const focusPendingRef = useRef<number | null>(null);

  // A session switch snaps the window rather than sliding it. The snap is a
  // time window, not a one-shot flag: the scroll restore re-measures the active
  // tick a few frames after the switch, and those follow-ups must land instantly
  // too. prevSession detects the switch; snapUntil holds the window open; the
  // load itself also snaps (a slow load can outlast the window).
  const prevSessionRef = useRef(sessionId);
  const snapUntilRef = useRef(0);
  const loadingRef = useRef(loading);

  const inView = new Set(visibleIds);
  const total = entries.length;
  const activeIndex = entries.findIndex((entry) => entry.id === activeId);

  // A thread only ever scrolls half the viewport at once, so the rail reads
  // at the same scale: the band fills that half at the tick's resting pitch.
  // Until the rail is measured, the whole list is the window.
  const capacity =
    railHeight > 0 ? windowCapacity(Math.floor(railHeight / 2)) : total;
  const windowed = total > capacity;

  // The ticks a windowed rail draws: the entries whose centres still sit in
  // the band, each at its taper. The run is contiguous, from `firstIndex` to
  // `lastIndex`, so focus and keyboard math index off it.
  const ticks: { index: number; scale: number }[] = [];
  if (windowed) {
    const from = Math.max(0, Math.floor(offset) - TAPER_EDGE);
    const to = Math.min(total - 1, Math.ceil(offset + capacity) + TAPER_EDGE);
    for (let index = from; index <= to; index += 1) {
      const scale = taperScale(index + 0.5, offset, capacity, TAPER_EDGE);
      if (scale > 0) ticks.push({ index, scale });
    }
  }
  const firstIndex = windowed ? ticks[0]?.index ?? 0 : 0;
  const lastIndex = windowed
    ? ticks[ticks.length - 1]?.index ?? -1
    : total - 1;
  const shownCount = windowed ? ticks.length : total;

  const tabbableIndex = shownCount
    ? clamp(focusedIndex ?? Math.max(0, activeIndex), firstIndex, lastIndex)
    : -1;

  // Hand the window to the crown: an ease already in flight adopts the new
  // target, and under reduced motion — or inside the post-switch snap window —
  // the window jumps without one.
  const setTarget = useCallback((value: number) => {
    if (value === targetRef.current && frameRef.current === null) return;
    targetRef.current = value;
    if (frameRef.current !== null) return;
    if (
      prefersReducedMotion() ||
      loadingRef.current ||
      performance.now() < snapUntilRef.current
    ) {
      offsetRef.current = value;
      setOffset(value);
      return;
    }
    const step = () => {
      const next = easeOffset(offsetRef.current, targetRef.current);
      offsetRef.current = next;
      setOffset(next);
      if (next === targetRef.current) {
        frameRef.current = null;
        return;
      }
      frameRef.current = requestAnimationFrame(step);
    };
    frameRef.current = requestAnimationFrame(step);
  }, []);

  useEffect(
    () => () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    },
    [],
  );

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

  // Open the snap window when the displayed session changes, and stop any ease
  // still carrying the old session's window. A layout effect so the window is
  // open before the follow effect below names the new target.
  useLayoutEffect(() => {
    if (prevSessionRef.current === sessionId) return;
    prevSessionRef.current = sessionId;
    snapUntilRef.current = performance.now() + SWITCH_SNAP_MS;
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
  }, [sessionId]);

  // Keep the load flag current for setTarget (a layout effect so it is set
  // before the follow effect reads it), and when the transcript finishes
  // loading reopen the snap window: the scroll restore settles over the next
  // few frames and re-measures the active tick, and those follow-ups must land
  // instantly, not ease.
  useLayoutEffect(() => {
    loadingRef.current = loading;
    if (!loading) {
      snapUntilRef.current = Math.max(
        snapUntilRef.current,
        performance.now() + SWITCH_SNAP_MS,
      );
    }
  }, [loading]);

  // The tick being read stays on the rail: when the thread scrolls past the
  // band, the target follows to the nearest edge and the ease carries it.
  useEffect(() => {
    setTarget(
      followWindow(targetRef.current, activeIndex, capacity, total),
    );
  }, [activeIndex, capacity, total, setTarget]);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail || !windowed) return undefined;
    wheelAccRef.current = 0;

    const onWheel = (event: WheelEvent) => {
      // Consume the gesture: this rail has no scrollbar, the window of ticks
      // slides under the pointer instead of moving the thread behind it.
      event.preventDefault();
      focusPendingRef.current = null;
      let acc = wheelAccRef.current;
      if (acc !== 0 && Math.sign(acc) !== Math.sign(event.deltaY)) acc = 0;
      acc += event.deltaY / WHEEL_NOTCH;
      const steps = Math.trunc(acc);
      wheelAccRef.current = acc - steps;
      if (steps === 0) return;

      // Steps stack on the target, so a fast flick queues travel the ease
      // then smooths out.
      const next = stepWindow(targetRef.current, steps, capacity, total);
      if (next === targetRef.current) {
        // At an end, drop the built-up travel so reversing feels immediate.
        wheelAccRef.current = 0;
        return;
      }
      setTarget(next);
    };

    rail.addEventListener("wheel", onWheel, { passive: false });
    return () => rail.removeEventListener("wheel", onWheel);
  }, [windowed, capacity, total, setTarget]);

  // A keyboard move rides the ease onto its tick: while a far target (Home,
  // End) is still sliding in, the entry is not drawn yet, so the intent
  // waits for the frame that brings it.
  useEffect(() => {
    const pending = focusPendingRef.current;
    if (pending === null || pending < firstIndex || pending > lastIndex)
      return;
    focusPendingRef.current = null;
    railRef.current
      ?.querySelectorAll<HTMLElement>(TICK)[pending - firstIndex]
      ?.focus();
  }, [offset, firstIndex, lastIndex]);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      onKeyDown?.(event);
      if (event.defaultPrevented) return;

      const tickEls = railRef.current?.querySelectorAll<HTMLElement>(TICK);
      if (!tickEls?.length) return;

      const current = Array.prototype.indexOf.call(tickEls, event.target);
      if (current === -1) return;

      // Home and End name absolute entries, so they chase the window with
      // them; the arrows walk one tick and pull the window along at the ends.
      const index = firstIndex + current;
      const target = {
        ArrowUp: index - 1,
        ArrowDown: index + 1,
        Home: 0,
        End: total - 1,
      }[event.key];
      if (target === undefined) return;

      event.preventDefault();
      const wanted = clamp(target, 0, total - 1);
      if (windowed)
        setTarget(followWindow(targetRef.current, wanted, capacity, total));
      focusPendingRef.current = wanted;
      const tick = tickEls[wanted - firstIndex];
      if (tick) {
        focusPendingRef.current = null;
        tick.focus();
      }
    },
    [onKeyDown, windowed, firstIndex, total, capacity, setTarget],
  );

  const renderTick = (
    entry: ConversationMapEntry,
    index: number,
    scale: number,
  ) => {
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
        // whole gutter; a windowed rail places its ticks on the band itself:
        // each entry's cell slides with the fractional offset, and the taper
        // shrinks the tick around its cell's centre.
        className={cn(
          "group flex items-center outline-none",
          windowed ? "absolute inset-x-0" : "max-h-3.5 min-h-0 flex-1",
        )}
        style={
          windowed
            ? {
                top: TICK_PITCH * (index - offset + (1 - scale) / 2),
                height: TICK_PITCH * scale,
                opacity: 0.35 + 0.65 * scale,
              }
            : undefined
        }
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
  };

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
      {windowed ? (
        // The band fills the cap height at the resting pitch; its ticks are
        // placed by the sliding offset, not by the flex flow.
        <div
          className="relative w-full"
          style={{ height: capacity * TICK_PITCH }}
        >
          {ticks.map(({ index, scale }) =>
            renderTick(entries[index], index, scale),
          )}
        </div>
      ) : (
        entries.map((entry, index) => renderTick(entry, index, 1))
      )}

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
