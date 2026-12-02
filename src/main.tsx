import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import "./app/overrides.css";
import App from "./app/App.tsx";
import { ErrorBoundary, ErrorFallback } from "./app/error-boundary";
import { applyFonts } from "./app/fonts";
import i18n from "./app/i18n";
import { initUserData, readPrefs } from "./app/user-data";

/** Load the user's file before the first render so theme and language are
 * right on the first paint; the index.html script only covers the gap. */
async function bootstrap() {
  await initUserData();
  document.documentElement.lang = readPrefs().language;
  window.dispatchEvent(
    new CustomEvent("katcpt:theme", { detail: readPrefs().theme }),
  );
  applyFonts(readPrefs().fonts);

  const container = document.getElementById("root");
  if (!container) throw new Error("Missing #root mount point in index.html");

  createRoot(container).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
}

void bootstrap().catch((error) => {
  console.error("bootstrap failed", error);
  const container = document.getElementById("root");
  if (container)
    createRoot(container).render(
      <ErrorFallback description={i18n.t("error.boot")} />,
    );
});
