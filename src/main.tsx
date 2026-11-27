import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import "./app/overrides.css";
import "./app/i18n";
import App from "./app/App.tsx";
import { initUserData, readPrefs } from "./app/user-data";

/** Load the user's file before the first render so theme and language are
 * right on the first paint; the index.html script only covers the gap. */
async function bootstrap() {
  await initUserData();
  window.dispatchEvent(
    new CustomEvent("katcpt:theme", { detail: readPrefs().theme }),
  );

  const container = document.getElementById("root");
  if (!container) throw new Error("Missing #root mount point in index.html");

  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void bootstrap();
