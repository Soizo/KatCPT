import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import "./app/overrides.css";
import { ErrorBoundary, ErrorFallback } from "./app/error-boundary";
import { installErrorLog } from "./app/error-log";
import i18n from "./app/i18n";
import { PreferencesApp } from "./app/preferences-app";
import { initUserData, readPrefs } from "./app/user-data";
import { WindowReady } from "./app/window-ready";
import { applyDocumentPrefs } from "./app/window-effects";
import { keepPreferencesLoaded, syncWindowBackground } from "./app/windows";

async function bootstrap() {
  installErrorLog();
  // The chat window already migrated sessions; settings never lists them.
  await initUserData({ sessions: false });
  applyDocumentPrefs(readPrefs());
  syncWindowBackground();
  addEventListener("katcpt:theme", syncWindowBackground);
  keepPreferencesLoaded();

  const container = document.getElementById("root");
  if (!container) throw new Error("Missing #root mount point in preferences");

  createRoot(container).render(
    <StrictMode>
      <WindowReady>
        <ErrorBoundary>
          <PreferencesApp />
        </ErrorBoundary>
      </WindowReady>
    </StrictMode>,
  );
}

void bootstrap().catch((error) => {
  console.error("preferences bootstrap failed", error);
  const container = document.getElementById("root");
  if (container)
    createRoot(container).render(
      <WindowReady>
        <ErrorFallback description={i18n.t("error.boot")} />
      </WindowReady>,
    );
});
