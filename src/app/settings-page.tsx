import { useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { LOCALES } from "./i18n";
import type { Prefs } from "./user-data";

type SectionId = "appearance" | "sidebar" | "language" | "about";

/** Left nav: grouped options, official sidebar group labels as dividers. */
const NAV: {
  groupKey: string;
  items: { id: SectionId; labelKey: string }[];
}[] = [
  {
    groupKey: "settings.group.preferences",
    items: [
      { id: "appearance", labelKey: "settings.item.appearance" },
      { id: "sidebar", labelKey: "settings.item.sidebar" },
      { id: "language", labelKey: "settings.item.language" },
    ],
  },
  {
    groupKey: "settings.group.about",
    items: [{ id: "about", labelKey: "settings.item.about" }],
  },
];

const sectionKey = (id: SectionId) =>
  NAV.flatMap((group) => group.items).find((item) => item.id === id)!.labelKey;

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
  const { t } = useTranslation();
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
            aria-label={t("settings.back")}
            data-slot="aui_settings-back"
            className="text-muted-foreground"
          >
            <ArrowLeft />
          </Button>
          <span className="text-sm font-medium">{t("settings.title")}</span>
        </SidebarHeader>
        <SidebarContent>
          {NAV.map((group) => (
            <SidebarGroup key={group.groupKey}>
              <SidebarGroupLabel className={mono}>
                {t(group.groupKey)}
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
      <SidebarInset data-slot="aui_settings-detail" className="overflow-y-auto">
        <div
          data-slot="aui_settings-section"
          className="mx-auto flex w-full max-w-xl flex-col gap-4 px-6 py-8"
        >
          <h2 className="text-sm font-medium">{t(sectionKey(section))}</h2>
          {section === "appearance" && (
            <ItemGroup>
              <Item variant="outline">
                <ItemContent>
                  <ItemTitle>{t("settings.theme")}</ItemTitle>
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
                      <TabsTrigger value="system">
                        {t("settings.theme.system")}
                      </TabsTrigger>
                      <TabsTrigger value="light">
                        {t("settings.theme.light")}
                      </TabsTrigger>
                      <TabsTrigger value="dark">
                        {t("settings.theme.dark")}
                      </TabsTrigger>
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
                  <ItemTitle>{t("settings.startCollapsed")}</ItemTitle>
                </ItemContent>
                <ItemActions>
                  <Switch
                    checked={prefs.sidebarCollapsed}
                    onCheckedChange={(value) =>
                      onPrefsChange({ ...prefs, sidebarCollapsed: value })
                    }
                    aria-label={t("settings.startCollapsed")}
                    data-slot="aui_settings-switch"
                  />
                </ItemActions>
              </Item>
            </ItemGroup>
          )}
          {section === "language" && (
            <ItemGroup>
              <Item variant="outline">
                <ItemContent>
                  <ItemTitle>{t("settings.language")}</ItemTitle>
                </ItemContent>
                <ItemActions>
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="sm"
                          data-slot="aui_settings-language-trigger"
                        />
                      }
                    >
                      {LOCALES.find((l) => l.id === prefs.language)?.name}
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuRadioGroup
                        value={prefs.language}
                        onValueChange={(value) =>
                          onPrefsChange({
                            ...prefs,
                            language: value as Prefs["language"],
                          })
                        }
                      >
                        {LOCALES.map((locale) => (
                          <DropdownMenuRadioItem
                            key={locale.id}
                            value={locale.id}
                            closeOnClick
                          >
                            {locale.name}
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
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
                    {t("settings.demo")}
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
