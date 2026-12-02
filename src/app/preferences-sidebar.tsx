/** Preferences nav: the registry grouped-sidebar structure (shadcn
 * sidebar-01, the create-page sidebar) verbatim — plain group labels,
 * stock menu buttons, rail — kept separate from the session/thread
 * sidebar, which stays the registry threadlist element. Only the
 * traffic-light slot and the drag region are project chrome. */

import { useTranslation } from "react-i18next";
import { ArrowLeft } from "lucide-react";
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
  SidebarRail,
} from "@/components/ui/sidebar";
import { TrafficLightRegion } from "./traffic-lights";

export type SectionId =
  | "appearance"
  | "sidebar"
  | "language"
  | "fonts"
  | "agent"
  | "models"
  | "data"
  | "about";

/** Left nav: grouped options, official sidebar group labels as dividers. */
export const NAV: {
  groupKey: string;
  items: { id: SectionId; labelKey: string }[];
}[] = [
  {
    groupKey: "preferences.group.general",
    items: [
      { id: "appearance", labelKey: "preferences.item.appearance" },
      { id: "sidebar", labelKey: "preferences.item.sidebar" },
      { id: "language", labelKey: "preferences.item.language" },
      { id: "fonts", labelKey: "preferences.item.fonts" },
      { id: "agent", labelKey: "preferences.item.agent" },
      { id: "models", labelKey: "preferences.item.models" },
      { id: "data", labelKey: "preferences.item.data" },
    ],
  },
  {
    groupKey: "preferences.group.about",
    items: [{ id: "about", labelKey: "preferences.item.about" }],
  },
];

export function PreferencesSidebar({
  section,
  onSelect,
  onBack,
}: {
  section: SectionId;
  onSelect: (id: SectionId) => void;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Sidebar data-slot="aui_preferences-nav">
      <SidebarHeader
        data-slot="aui_preferences-header"
        data-tauri-drag-region="deep"
        className="flex-row items-center gap-0"
      >
        <TrafficLightRegion />
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              onClick={onBack}
              aria-label={t("preferences.back")}
              data-slot="aui_preferences-back"
            >
              <ArrowLeft />
              <span className="font-medium">{t("preferences.title")}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {NAV.map((group) => (
          <SidebarGroup key={group.groupKey}>
            <SidebarGroupLabel>{t(group.groupKey)}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => (
                  <SidebarMenuItem key={item.id}>
                    <SidebarMenuButton
                      isActive={section === item.id}
                      onClick={() => onSelect(item.id)}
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
      <SidebarRail />
    </Sidebar>
  );
}
