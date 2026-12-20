import { useSidebar } from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";

/** The native macOS traffic lights are overlaid at the window's top-left by
 * Tauri (titleBarStyle "Overlay" + trafficLightPosition in tauri.conf.json).
 * This empty slot reserves room for them; the surrounding header carries
 * data-tauri-drag-region="deep", so the whole strip drags the window. The
 * light group spans x=16..68; the 75px slot plus the container's 8px padding
 * clears it, and the header rows use gap-0 so the slot width alone sets the
 * spacing before the control that follows. */
export function TrafficLightRegion({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn("w-[75px] shrink-0 self-stretch", className)}
    />
  );
}

/** In the toolbar the lights only overlap the top-left when the sidebar is
 * out of the way — collapsed on desktop, or the mobile sheet — so the slot
 * appears only then; with the sidebar open the lights sit over its header.
 * The slot snaps with the sidebar gap (which is instant now): animating its
 * width would shove the toggle and title sideways on a different curve than
 * the inset, reading as a stray slide. */
export function ToolbarTrafficLights() {
  const { state, isMobile } = useSidebar();
  const reserve = isMobile || state === "collapsed";
  return <TrafficLightRegion className={cn(reserve ? "w-[75px]" : "w-0")} />;
}
