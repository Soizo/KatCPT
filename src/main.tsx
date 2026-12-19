import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import "./app/overrides.css";
import App from "./app/App.tsx";
import { ErrorBoundary, ErrorFallback } from "./app/error-boundary";
import { installErrorLog } from "./app/error-log";
import i18n from "./app/i18n";
import { initUserData, readPrefs } from "./app/user-data";
import { WindowReady } from "./app/window-ready";
import { applyDocumentPrefs } from "./app/window-effects";
import {
  closePreferencesWithLastChat,
  scheduleChatWarmup,
  schedulePreferencesWarmup,
  syncWindowBackground,
} from "./app/windows";

/** Load the user's file before the first render so theme and language are
 * right on the first paint; the index.html script only covers the gap. */
async function bootstrap() {
  installErrorLog();
  await initUserData();
  applyDocumentPrefs(readPrefs());
  syncWindowBackground();
  addEventListener("katcpt:theme", syncWindowBackground);
  closePreferencesWithLastChat();

  const container = document.getElementById("root");
  if (!container) throw new Error("Missing #root mount point in index.html");

  createRoot(container).render(
    <StrictMode>
      <WindowReady>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </WindowReady>
    </StrictMode>,
  );

  // Warm the settings webview off the critical path; its first open then
  // only has to show an already-rendered window.
  schedulePreferencesWarmup();
  // Keep a spare chat window warm so opening the next one is instant.
  scheduleChatWarmup();
}

void bootstrap().catch((error) => {
  console.error("bootstrap failed", error);
  const container = document.getElementById("root");
  if (container)
    createRoot(container).render(
      <WindowReady>
        <ErrorFallback description={i18n.t("error.boot")} />
      </WindowReady>,
    );
});
