import { useState, type CSSProperties } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
} from "@/components/ui/sidebar";
import { mono } from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";

export type Prefs = {
  /** Open the chat with the thread list hidden. */
  sidebarCollapsed: boolean;
  /** Theme override; "system" follows the OS. */
  theme: "system" | "light" | "dark";
};

/** Left nav: grouped options, official sidebar group labels as dividers. */
const NAV = [
  {
    group: "preferences",
    items: [
      { id: "appearance", label: "Appearance" },
      { id: "sidebar", label: "Sidebar" },
    ],
  },
  { group: "about", items: [{ id: "about", label: "About" }] },
] as const;

type SectionId = (typeof NAV)[number]["items"][number]["id"];

const SECTION_TITLES: Record<SectionId, string> = {
  appearance: "Appearance",
  sidebar: "Sidebar",
  about: "About",
};

/** Standalone settings view: official sidebar nav left, item rows right. */
export function SettingsPage({
  prefs,
  onPrefsChange,
  onBack,
}: {
  prefs: Prefs;
  onPrefsChange: (prefs: Prefs) => void;
  onBack: () => void;
}) {
  const [section, setSection] = useState<SectionId>("appearance");

  return (
    <SidebarProvider
      data-slot="aui_settings-page"
      className="h-dvh min-h-0"
      style={{ "--sidebar-width": "14rem" } as CSSProperties}
    >
      <Sidebar
        collapsible="none"
        className="border-r"
        data-slot="aui_settings-nav"
      >
        <SidebarHeader
          data-slot="aui_settings-header"
          className="flex-row items-center gap-2"
        >
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onBack}
            aria-label="Back to chat"
            data-slot="aui_settings-back"
            className="text-muted-foreground"
          >
            <ArrowLeft />
          </Button>
          <span className="text-sm font-medium">Settings</span>
        </SidebarHeader>
        <SidebarContent>
          {NAV.map((group) => (
            <SidebarGroup key={group.group}>
              <SidebarGroupLabel className={mono}>
                {group.group}
              </SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {group.items.map((item) => (
                    <SidebarMenuItem key={item.id}>
                      <SidebarMenuButton
                        isActive={section === item.id}
                        onClick={() => setSection(item.id)}
                        data-slot={`aui_settings-nav-${item.id}`}
                      >
                        {item.label}
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ))}
        </SidebarContent>
      </Sidebar>
      <SidebarInset data-slot="aui_settings-detail" className="overflow-y-auto">
        <div
          data-slot="aui_settings-section"
          className="mx-auto flex w-full max-w-xl flex-col gap-4 px-6 py-8"
        >
          <h2 className="text-sm font-medium">{SECTION_TITLES[section]}</h2>
          {section === "appearance" && (
            <ItemGroup>
              <Item variant="outline">
                <ItemContent>
                  <ItemTitle>Theme</ItemTitle>
                </ItemContent>
                <ItemActions>
                  <Tabs
                    value={prefs.theme}
                    onValueChange={(value) =>
                      onPrefsChange({
                        ...prefs,
                        theme: value as Prefs["theme"],
                      })
                    }
                    data-slot="aui_settings-theme"
                  >
                    <TabsList>
                      <TabsTrigger value="system">System</TabsTrigger>
                      <TabsTrigger value="light">Light</TabsTrigger>
                      <TabsTrigger value="dark">Dark</TabsTrigger>
                    </TabsList>
                  </Tabs>
                </ItemActions>
              </Item>
            </ItemGroup>
          )}
          {section === "sidebar" && (
            <ItemGroup>
              <Item variant="outline">
                <ItemContent>
                  <ItemTitle>Start collapsed</ItemTitle>
                </ItemContent>
                <ItemActions>
                  <Switch
                    checked={prefs.sidebarCollapsed}
                    onCheckedChange={(value) =>
                      onPrefsChange({ ...prefs, sidebarCollapsed: value })
                    }
                    aria-label="Start collapsed"
                    data-slot="aui_settings-switch"
                  />
                </ItemActions>
              </Item>
            </ItemGroup>
          )}
          {section === "about" && (
            <ItemGroup>
              <Item variant="outline">
                <ItemContent>
                  <ItemTitle>KatCPT</ItemTitle>
                </ItemContent>
                <ItemActions>
                  <span className={cn(mono, "text-muted-foreground")}>
                    demo
                  </span>
                </ItemActions>
              </Item>
            </ItemGroup>
          )}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
