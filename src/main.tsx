import { StrictMode, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import "./app/overrides.css";
import App from "./app/App.tsx";
import { ErrorBoundary, ErrorFallback } from "./app/error-boundary";
import { applyFonts } from "./app/fonts";
import i18n from "./app/i18n";
import { initUserData, readPrefs } from "./app/user-data";
import { revealWindow, syncWindowBackground } from "./app/windows";

/** Each window is created hidden: the webview shows a blank native frame
 * until React commits. Reveal once that first frame exists. */
function Ready({ children }: { children: ReactNode }) {
  useEffect(() => {
    revealWindow();
  }, []);
  return <>{children}</>;
}

/** Load the user's file before the first render so theme and language are
 * right on the first paint; the index.html script only covers the gap. */
async function bootstrap() {
  await initUserData();
  document.documentElement.lang = readPrefs().language;
  window.dispatchEvent(
    new CustomEvent("katcpt:theme", { detail: readPrefs().theme }),
  );
  applyFonts(readPrefs().fonts);
  syncWindowBackground();
  addEventListener("katcpt:theme", syncWindowBackground);

  const container = document.getElementById("root");
  if (!container) throw new Error("Missing #root mount point in index.html");

  createRoot(container).render(
    <StrictMode>
      <Ready>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </Ready>
    </StrictMode>,
  );
}

void bootstrap().catch((error) => {
  console.error("bootstrap failed", error);
  const container = document.getElementById("root");
  if (container)
    createRoot(container).render(
      <Ready>
        <ErrorFallback description={i18n.t("error.boot")} />
      </Ready>,
    );
});
