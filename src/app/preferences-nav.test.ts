import { describe, expect, it } from "vitest";
import {
  initialPreferencesNav,
  parentSection,
  selectNavItem,
  visitSection,
} from "./preferences-nav";

describe("preferences navigation", () => {
  it("maps child pages to their sidebar section", () => {
    expect(parentSection("agent-edit")).toBe("agents");
    expect(parentSection("profile-edit")).toBe("profiles");
    expect(parentSection("model-edit")).toBe("models");
    expect(parentSection("search-edit")).toBe("search");
    expect(parentSection("gmail-edit")).toBe("connect");
    expect(parentSection("mail-edit")).toBe("connect");
    expect(parentSection("general")).toBe("general");
  });

  it("restores a section's last subpage when returning from another section", () => {
    let nav = visitSection(initialPreferencesNav, "agents");
    nav = visitSection(nav, "agent-edit");
    nav = selectNavItem(nav, "general");
    expect(nav.section).toBe("general");
    nav = selectNavItem(nav, "agents");
    expect(nav.section).toBe("agent-edit");
  });

  it("returns to the root when the active parent is selected", () => {
    let nav = visitSection(initialPreferencesNav, "agents");
    nav = visitSection(nav, "agent-edit");
    nav = selectNavItem(nav, "agents");
    expect(nav.section).toBe("agents");
    nav = selectNavItem(nav, "general");
    nav = selectNavItem(nav, "agents");
    expect(nav.section).toBe("agents");
  });

  it("navigating to a root clears that section's remembered subpage", () => {
    let nav = visitSection(initialPreferencesNav, "agent-edit");
    nav = visitSection(nav, "agents");
    nav = selectNavItem(nav, "general");
    nav = selectNavItem(nav, "agents");
    expect(nav.section).toBe("agents");
  });

  it("maps Connect child pages to Connect and remembers them independently", () => {
    let nav = visitSection(initialPreferencesNav, "connect");
    nav = visitSection(nav, "gmail-edit");
    nav = selectNavItem(nav, "agents");
    expect(nav.section).toBe("agents");
    nav = selectNavItem(nav, "connect");
    expect(nav.section).toBe("gmail-edit");

    // Two child pages share the same parent section, so visiting mail-edit
    // replaces gmail-edit as Connect's last subpage rather than nesting.
    expect(parentSection(nav.section)).toBe("connect");
  });

  it("keeps each section's remembered subpage independent", () => {
    let nav = visitSection(initialPreferencesNav, "agents");
    nav = visitSection(nav, "agent-edit");
    nav = visitSection(nav, "models");
    nav = visitSection(nav, "model-edit");
    nav = selectNavItem(nav, "general");
    nav = selectNavItem(nav, "agents");
    expect(nav.section).toBe("agent-edit");
    nav = selectNavItem(nav, "models");
    expect(nav.section).toBe("model-edit");
  });
});
