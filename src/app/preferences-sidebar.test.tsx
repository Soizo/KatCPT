// @vitest-environment happy-dom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SidebarProvider } from "@/components/ui/sidebar";
import "./i18n";
import { PreferencesSidebar } from "./preferences-sidebar";

describe("PreferencesSidebar", () => {
  it("keeps registry Sidebar's structural data-slots on panel and gap", () => {
    // Registry <Sidebar {...props}> spreads props onto its fixed panel.
    // Passing data-slot (e.g. data-slot="aui_preferences-nav") overwrote
    // data-slot="sidebar-container", so overrides.css width-transition and
    // resize rules stopped matching and dragging lagged up to ~200px behind.
    const html = renderToStaticMarkup(
      <SidebarProvider defaultOpen>
        <PreferencesSidebar section="general" onSelect={() => {}} />
      </SidebarProvider>,
    );
    expect(html).toContain('data-slot="sidebar-container"');
    expect(html).toContain('data-slot="sidebar-gap"');
    expect(html).toContain('data-slot="aui_preferences-nav-general"');
    // Click-toggle rail is intentionally omitted (drag resize replaces it).
    expect(html).not.toContain('data-slot="sidebar-rail"');
  });
});
