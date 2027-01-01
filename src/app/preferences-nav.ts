/** Preferences navigation remembers the last page visited under each sidebar
 * section, so returning to a section restores its subpage instead of its root.
 * Selecting the already-active parent section returns to that root. */

import type { SectionId } from "./preferences-sidebar";

/** Child pages belong to the sidebar section that lists them. */
const PARENT_SECTION: Partial<Record<SectionId, SectionId>> = {
  "profile-edit": "profiles",
  "agent-edit": "agents",
  "model-edit": "models",
  "search-edit": "search",
  "gmail-edit": "connect",
  "mail-edit": "connect",
  licenses: "about",
};

/** The sidebar row that represents a page. */
export const parentSection = (id: SectionId): SectionId =>
  PARENT_SECTION[id] ?? id;

export type PreferencesNav = {
  section: SectionId;
  /** Last child page visited under each parent section. */
  lastSection: Partial<Record<SectionId, SectionId>>;
};

export const initialPreferencesNav: PreferencesNav = {
  section: "general",
  lastSection: {},
};

/** Record a page visit: child pages are remembered by their parent, while
 * visiting a root forgets any remembered child for that section. */
export const visitSection = (
  nav: PreferencesNav,
  section: SectionId,
): PreferencesNav => {
  const parent = parentSection(section);
  const lastSection = { ...nav.lastSection };
  if (parent === section) delete lastSection[section];
  else lastSection[parent] = section;
  return { section, lastSection };
};

/** Sidebar selection: clicking the section that owns the current page returns
 * to its root; selecting another section restores its last visited child. */
export const selectNavItem = (
  nav: PreferencesNav,
  id: SectionId,
): PreferencesNav => {
  if (id === parentSection(nav.section)) return visitSection(nav, id);
  return visitSection(nav, nav.lastSection[id] ?? id);
};
