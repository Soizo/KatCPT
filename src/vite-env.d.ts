/// <reference types="vite/client" />

declare const __KATCPT_COMMIT_SHA__: string;

/** Test-only query suffixes instantiate a module once per simulated webview so
 * module-level `source` tokens and caches stay separate like real windows. */
declare module "*?mirror-window-a" {
  export * from "@/app/window-mirror";
}

declare module "*?mirror-window-b" {
  export * from "@/app/window-mirror";
}

declare module "*?activity-window-a" {
  export * from "@/app/session-activity";
}

declare module "*?activity-window-b" {
  export * from "@/app/session-activity";
}
