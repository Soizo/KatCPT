import i18n from "i18next";
import { initReactI18next } from "react-i18next";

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
    "Profiles, agents, sessions and settings in one YAML file you can edit.",
  "settings.data.reveal": "Reveal",
  "settings.data.reload": "Reload",
  "settings.data.export": "Export",
  "settings.data.invalid":
    "Couldn't read the data file; it was left untouched.",
  "settings.demo": "demo",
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
