import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import "./app/overrides.css";
import { ErrorBoundary, ErrorFallback } from "./app/error-boundary";
import { installErrorLog } from "./app/error-log";
import i18n from "./app/i18n";
import { PreferencesApp } from "./app/preferences-app";
import {
  initUserData,
  readPrefs,
  readUserData,
  switchLocalProfile,
} from "./app/user-data";
import type { SectionId } from "./app/preferences-sidebar";
import { WindowReady } from "./app/window-ready";
import { applyDocumentPrefs } from "./app/window-effects";
import { keepPreferencesLoaded, syncWindowBackground } from "./app/windows";

async function bootstrap() {
  installErrorLog();
  // The chat window already migrated sessions; settings never lists them.
  await initUserData({ sessions: false });
  const params = new URLSearchParams(window.location.search);
  switchLocalProfile(params.get("profile") ?? readUserData().activeProfileId);
  const sectionParam = params.get("section") as SectionId | null;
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
          <PreferencesApp
            initialSection={sectionParam}
            initialAgentEditId={params.get("agent")}
          />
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
