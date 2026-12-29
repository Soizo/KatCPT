import { useEffect, type ReactNode } from "react";
import { revealWindow } from "./windows";

/** The window starts hidden; reveal it after the first frame commits. */
export function WindowReady({ children }: { children: ReactNode }) {
  useEffect(() => {
    revealWindow();
  }, []);
  return <>{children}</>;
}
