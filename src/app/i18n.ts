import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { readPrefs } from "./user-data";

/** Available locales; names stay in their own language, never translated. */
export const LOCALES = [{ id: "en", name: "English" }] as const;

export type Locale = (typeof LOCALES)[number]["id"];

/** App-layer copy only; registry components own their strings. */
const en = {
  "settings.title": "Settings",
  "settings.back": "Back to chat",
  "settings.group.preferences": "preferences",
  "settings.group.about": "about",
  "settings.item.appearance": "Appearance",
  "settings.item.sidebar": "Sidebar",
  "settings.item.language": "Language",
  "settings.item.data": "Data",
  "settings.item.about": "About",
  "settings.theme": "Theme",
  "settings.theme.system": "System",
  "settings.theme.light": "Light",
  "settings.theme.dark": "Dark",
  "settings.startCollapsed": "Start collapsed",
  "settings.language": "Language",
  "settings.data.title": "User data",
  "settings.data.description":
    "Profiles, agents, sessions and settings in one JSON file.",
  "settings.data.export": "Export",
  "settings.data.import": "Import",
  "settings.data.invalid": "Not a valid KatCPT data file.",
  "settings.demo": "demo",
  "agents.label": "Agents",
  "chat.newChat": "New Chat",
};

i18n.use(initReactI18next).init({
  resources: { en: { translation: en } },
  lng: readPrefs().language,
  fallbackLng: "en",
  interpolation: { escapeValue: false },
});

export default i18n;
