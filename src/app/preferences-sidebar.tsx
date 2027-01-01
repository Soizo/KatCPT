/** Preferences nav: the registry grouped-sidebar structure (shadcn
 * sidebar-01, the create-page sidebar) — plain group labels and stock
 * menu buttons — kept separate from the session/thread sidebar, which
 * stays the registry threadlist element. Traffic-light slot, window
 * title, drag region and (in preferences-page.tsx) drag-resize handle
 * are project chrome; no click-toggle rail. */

import { useTranslation } from "react-i18next";
import {
  AppWindowIcon,
  BotIcon,
  InfoIcon,
  type LucideIcon,
} from "@filled-lucide/react";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { TrafficLightRegion } from "./traffic-lights";

export type SectionId =
  | "profiles"
  | "profile-edit"
  | "general"
  | "fonts"
  | "shortcuts"
  | "agent-edit"
  | "agents"
  | "models"
  | "model-edit"
  | "search"
  | "search-edit"
  | "connect"
  | "gmail-edit"
  | "mail-edit"
  | "services"
  | "data"
  | "about"
  | "licenses";

/** Left nav: high-level groups, official sidebar group labels as dividers.
 * Small preferences live as sections inside a page; the agent and provider
 * editors are children of their list pages, opened from a row. */
export const NAV: {
  groupKey: string;
  icon: LucideIcon;
  items: { id: SectionId; labelKey: string }[];
}[] = [
  {
    groupKey: "preferences.group.application",
    icon: AppWindowIcon,
    items: [
      { id: "general", labelKey: "preferences.item.general" },
      { id: "profiles", labelKey: "preferences.item.profiles" },
      { id: "fonts", labelKey: "preferences.item.fonts" },
      { id: "shortcuts", labelKey: "preferences.item.shortcuts" },
      { id: "data", labelKey: "preferences.item.data" },
    ],
  },
  {
    groupKey: "preferences.group.assistant",
    icon: BotIcon,
    items: [
      { id: "models", labelKey: "preferences.item.models" },
      { id: "agents", labelKey: "preferences.item.agents" },
      { id: "search", labelKey: "preferences.item.search" },
      { id: "connect", labelKey: "preferences.item.connect" },
      { id: "services", labelKey: "preferences.item.services" },
    ],
  },
  {
    groupKey: "preferences.group.about",
    icon: InfoIcon,
    items: [{ id: "about", labelKey: "preferences.item.about" }],
  },
];

export function PreferencesSidebar({
  section,
  onSelect,
}: {
  section: SectionId;
  onSelect: (id: SectionId) => void;
}) {
  const { t } = useTranslation();
  const { isMobile, setOpenMobile } = useSidebar();
  // Never pass `data-slot` to <Sidebar>: registry Sidebar spreads {...props}
  // onto its fixed panel and would overwrite data-slot="sidebar-container",
  // which breaks every width-transition/resize rule in overrides.css.
  return (
    <Sidebar>
      <SidebarHeader
        data-slot="aui_preferences-header"
        data-tauri-drag-region="deep"
        className="flex-row items-center gap-0"
      >
        <TrafficLightRegion />
        <SidebarMenu>
          <SidebarMenuItem>
            <span
              data-slot="aui_preferences-title"
              className="flex h-9 w-full items-center truncate px-3 text-sm font-medium"
            >
              {t("preferences.title")}
            </span>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {NAV.map((group) => (
          <SidebarGroup key={group.groupKey}>
            <SidebarGroupLabel className="gap-2 font-mono">
              <group.icon />
              {t(group.groupKey)}
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => (
                  <SidebarMenuItem key={item.id}>
                    <SidebarMenuButton
                      isActive={section === item.id}
                      aria-current={section === item.id ? "page" : undefined}
                      onClick={() => {
                        onSelect(item.id);
                        if (isMobile) setOpenMobile(false);
                      }}
                      data-slot={`aui_preferences-nav-${item.id}`}
                    >
                      {t(item.labelKey)}
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
    </Sidebar>
  );
}
