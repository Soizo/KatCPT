import {
  useEffect,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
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
  ItemDescription,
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
import { AgentSection } from "./agent-section";
import { ModelsSection } from "./models-section";
import { TrafficLightRegion } from "./traffic-lights";
import {
  exportUserData,
  reloadUserData,
  revealUserData,
  subscribeUserData,
  userDataLoadFailed,
  userDataPath,
  userDataSaveFailed,
  type Prefs,
} from "./user-data";

type SectionId =
  "appearance" | "sidebar" | "language" | "agent" | "models" | "data" | "about";

/** Left nav: grouped options, official sidebar group labels as dividers. */
const NAV: {
  groupKey: string;
  items: { id: SectionId; labelKey: string }[];
}[] = [
  {
    groupKey: "preferences.group.general",
    items: [
      { id: "appearance", labelKey: "preferences.item.appearance" },
      { id: "sidebar", labelKey: "preferences.item.sidebar" },
      { id: "language", labelKey: "preferences.item.language" },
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

const sectionKey = (id: SectionId) =>
  NAV.flatMap((group) => group.items).find((item) => item.id === id)!.labelKey;

/** Standalone preferences view: official sidebar nav left, item rows right. */
export function PreferencesPage({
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
  const [path, setPath] = useState("");
  // Live store flags: a broken file or a failed write shows up immediately.
  const dataError = useSyncExternalStore(subscribeUserData, () =>
    userDataLoadFailed() ? "invalid" : userDataSaveFailed() ? "save" : null,
  );

  useEffect(() => {
    void userDataPath()
      .then(setPath)
      .catch(() => {});
  }, []);

  /** Re-read the file the user may have edited; store flags drive the UI. */
  const handleReload = () => {
    void reloadUserData().catch(() => {});
  };

  /** Export is a backup copy; the live file stays the source of truth. */
  const handleExport = async () => {
    const target = await save({
      defaultPath: "katcpt-user-data.yaml",
      filters: [{ name: "YAML", extensions: ["yaml", "yml"] }],
    });
    if (target)
      await invoke("write_export", {
        path: target,
        contents: await exportUserData(),
      });
  };

  return (
    <SidebarProvider
      data-slot="aui_preferences-page"
      className="h-dvh min-h-0"
      style={{ "--sidebar-width": "14rem" } as CSSProperties}
    >
      <Sidebar
        collapsible="none"
        className="border-r"
        data-slot="aui_preferences-nav"
      >
        <SidebarHeader
          data-slot="aui_preferences-header"
          data-tauri-drag-region="deep"
          className="flex-row items-center gap-0"
        >
          <TrafficLightRegion />
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onBack}
            aria-label={t("preferences.back")}
            data-slot="aui_preferences-back"
            className="text-muted-foreground"
          >
            <ArrowLeft />
          </Button>
          <span className="text-sm font-medium">{t("preferences.title")}</span>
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
      <SidebarInset
        data-slot="aui_preferences-detail"
        className="overflow-y-auto"
      >
        <div
          data-slot="aui_preferences-section"
          className="mx-auto flex w-full max-w-xl flex-col gap-4 px-6 py-8"
        >
          <h2 className="text-sm font-medium">{t(sectionKey(section))}</h2>
          {section === "appearance" && (
            <ItemGroup>
              <Item variant="outline">
                <ItemContent>
                  <ItemTitle>{t("preferences.theme")}</ItemTitle>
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
                    data-slot="aui_preferences-theme"
                  >
                    <TabsList>
                      <TabsTrigger value="system">
                        {t("preferences.theme.system")}
                      </TabsTrigger>
                      <TabsTrigger value="light">
                        {t("preferences.theme.light")}
                      </TabsTrigger>
                      <TabsTrigger value="dark">
                        {t("preferences.theme.dark")}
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
                  <ItemTitle>{t("preferences.startCollapsed")}</ItemTitle>
                </ItemContent>
                <ItemActions>
                  <Switch
                    checked={prefs.sidebarCollapsed}
                    onCheckedChange={(value) =>
                      onPrefsChange({ ...prefs, sidebarCollapsed: value })
                    }
                    aria-label={t("preferences.startCollapsed")}
                    data-slot="aui_preferences-switch"
                  />
                </ItemActions>
              </Item>
            </ItemGroup>
          )}
          {section === "language" && (
            <ItemGroup>
              <Item variant="outline">
                <ItemContent>
                  <ItemTitle>{t("preferences.language")}</ItemTitle>
                </ItemContent>
                <ItemActions>
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="sm"
                          data-slot="aui_preferences-language-trigger"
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
          {section === "agent" && <AgentSection />}
          {section === "models" && <ModelsSection />}
          {section === "data" && (
            <ItemGroup>
              <Item variant="outline">
                <ItemContent>
                  <ItemTitle>{t("preferences.data.title")}</ItemTitle>
                  <ItemDescription
                    className={dataError ? "text-destructive" : undefined}
                  >
                    {dataError
                      ? t(
                          dataError === "invalid"
                            ? "preferences.data.invalid"
                            : "preferences.data.saveFailed",
                        )
                      : t("preferences.data.description")}
                  </ItemDescription>
                  {path && (
                    <span
                      className={cn(
                        mono,
                        "text-muted-foreground break-all text-xs",
                      )}
                      data-slot="aui_preferences-data-path"
                    >
                      {path}
                    </span>
                  )}
                </ItemContent>
                <ItemActions>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void revealUserData()}
                    data-slot="aui_preferences-reveal"
                  >
                    {t("preferences.data.reveal")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void handleReload()}
                    data-slot="aui_preferences-reload"
                  >
                    {t("preferences.data.reload")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void handleExport()}
                    data-slot="aui_preferences-export"
                  >
                    {t("preferences.data.export")}
                  </Button>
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
                    {t("preferences.demo")}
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
