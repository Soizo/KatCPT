import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import "./app/overrides.css";
import App from "./app/App.tsx";
import { ErrorBoundary, ErrorFallback } from "./app/error-boundary";
import { installErrorLog } from "./app/error-log";
import i18n from "./app/i18n";
import {
  initUserData,
  readUserData,
  readPrefs,
  switchLocalProfile,
} from "./app/user-data";
import { WindowReady } from "./app/window-ready";
import { applyDocumentPrefs } from "./app/window-effects";
import {
  closePreferencesWithLastChat,
  syncWindowBackground,
} from "./app/windows";

/** Load the user's file before the first render so theme and language are
 * right on the first paint; the index.html script only covers the gap. */
async function bootstrap() {
  installErrorLog();
  await initUserData();
  // A window opened with ?profile= binds to that Profile before first paint.
  const requestedProfile = new URLSearchParams(window.location.search).get(
    "profile",
  );
  switchLocalProfile(requestedProfile ?? readUserData().activeProfileId);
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
