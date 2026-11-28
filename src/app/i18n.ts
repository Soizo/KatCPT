import i18n from "i18next";
import { initReactI18next } from "react-i18next";

/** Available locales; names stay in their own language, never translated. */
export const LOCALES = [{ id: "en", name: "English" }] as const;

export type Locale = (typeof LOCALES)[number]["id"];

/** App-layer copy only; registry components own their strings. */
const en = {
  "preferences.title": "Preferences",
  "preferences.back": "Back to chat",
  "preferences.group.general": "general",
  "preferences.group.about": "about",
  "preferences.item.appearance": "Appearance",
  "preferences.item.sidebar": "Sidebar",
  "preferences.item.language": "Language",
  "preferences.item.data": "Data",
  "preferences.item.about": "About",
  "preferences.theme": "Theme",
  "preferences.theme.system": "System",
  "preferences.theme.light": "Light",
  "preferences.theme.dark": "Dark",
  "preferences.startCollapsed": "Start collapsed",
  "preferences.language": "Language",
  "preferences.data.title": "User data",
  "preferences.data.description":
    "Profiles, agents and preferences in one YAML file you can edit; sessions live in their own folders.",
  "preferences.data.reveal": "Reveal",
  "preferences.data.reload": "Reload",
  "preferences.data.export": "Export",
  "preferences.data.invalid":
    "Couldn't read the data file; it was left untouched.",
  "preferences.demo": "demo",
  "agents.label": "Agents",
  "session.new": "New Session",
};

i18n.use(initReactI18next).init({
  resources: { en: { translation: en } },
  // App syncs the stored locale once user data has loaded.
  lng: "en",
  fallbackLng: "en",
  interpolation: { escapeValue: false },
});

export default i18n;
