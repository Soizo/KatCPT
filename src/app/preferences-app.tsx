/** The settings window's root. Deliberately outside App: the preferences
 * entry imports this module alone, so its webview never parses the chat
 * runtime, transcript elements or highlighter bundles. */

import { useSyncExternalStore } from "react";
import { PreferencesPage } from "./preferences-page";
import { useWindowEffects } from "./window-effects";
import { readPrefs, subscribeUserData, writePrefs } from "./user-data";

export function PreferencesApp() {
  const prefs = useSyncExternalStore(subscribeUserData, readPrefs);
  useWindowEffects(prefs);

  return <PreferencesPage prefs={prefs} onPrefsChange={writePrefs} />;
}
