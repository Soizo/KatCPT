import { useEffect, type ReactNode } from "react";
import { isPreferencesWarmup, revealWindow } from "./windows";

/** The window starts hidden. Reveal it after React commits the first frame;
 * a background warm-up of the settings window stays hidden until asked for. */
export function WindowReady({ children }: { children: ReactNode }) {
  useEffect(() => {
    if (!isPreferencesWarmup()) revealWindow();
  }, []);
  return <>{children}</>;
}
