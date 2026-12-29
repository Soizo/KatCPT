/** The settings window's root. Uses its own HTML/JS entry, outside the chat
 * shell; heavy editor sections are lazy-loaded by the settings page. */

import { useSyncExternalStore } from "react";
import { PreferencesPage } from "./preferences-page";
import { useWindowEffects } from "./window-effects";
import { readPrefs, subscribeUserData, writePrefs } from "./user-data";

export function PreferencesApp() {
  const prefs = useSyncExternalStore(subscribeUserData, readPrefs);
  useWindowEffects(prefs);

  return <PreferencesPage prefs={prefs} onPrefsChange={writePrefs} />;
}
