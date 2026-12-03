import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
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
  ItemTitle,
} from "@/components/ui/item";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { mono } from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import { DEV_BUILD } from "./defaults";
import { LOCALES } from "./i18n";
import { AllAgentsSection, ThisAgentSection } from "./agent-section";
import { FontsSection } from "./fonts-section";
import { ModelsSection } from "./models-section";
import { NAV, PreferencesSidebar, type SectionId } from "./preferences-sidebar";
import { SettingsCard, SettingsRow, SettingsSection } from "./settings-section";
import { ToolbarTrafficLights } from "./traffic-lights";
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

const sectionKey = (id: SectionId) =>
  NAV.flatMap((group) => group.items).find((item) => item.id === id)!.labelKey;

/** Standalone preferences view: sidebar nav left, compact sections right. */
export function PreferencesPage({
  prefs,
  onPrefsChange,
}: {
  prefs: Prefs;
  onPrefsChange: (prefs: Prefs) => void;
}) {
  const { t } = useTranslation();
  const [section, setSection] = useState<SectionId>("general");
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
    <SidebarProvider data-slot="aui_preferences-page" className="h-dvh min-h-0">
      <PreferencesSidebar section={section} onSelect={setSection} />
      <SidebarInset
        data-slot="aui_preferences-detail"
        className="overflow-y-auto"
      >
        {/* Same title bar as the chat window: traffic-light room when the
            sidebar is out of the way, the sidebar toggle, and the page title. */}
        <header
          data-slot="aui_preferences-detail-header"
          data-tauri-drag-region="deep"
          className="bg-background sticky top-0 z-10 flex h-(--aui-header-height) shrink-0 items-center gap-0 px-2"
        >
          <ToolbarTrafficLights />
          <SidebarTrigger className="text-muted-foreground shrink-0" />
          <h1
            data-slot="aui_preferences-page-title"
            className="min-w-0 truncate text-sm font-semibold"
          >
            {t(sectionKey(section))}
          </h1>
        </header>
        <div
          data-slot="aui_preferences-body"
          className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-6 pt-3 pb-4"
        >
          {section === "general" && (
            <>
              <SettingsSection title={t("preferences.section.appearance")}>
                <SettingsCard>
                  <SettingsRow label={t("preferences.theme")}>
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
                  </SettingsRow>
                </SettingsCard>
              </SettingsSection>
              <SettingsSection title={t("preferences.section.sidebar")}>
                <SettingsCard>
                  <SettingsRow label={t("preferences.startCollapsed")}>
                    <Switch
                      checked={prefs.sidebarCollapsed}
                      onCheckedChange={(value) =>
                        onPrefsChange({ ...prefs, sidebarCollapsed: value })
                      }
                      aria-label={t("preferences.startCollapsed")}
                      data-slot="aui_preferences-switch"
                    />
                  </SettingsRow>
                </SettingsCard>
              </SettingsSection>
              <SettingsSection title={t("preferences.section.language")}>
                <SettingsCard>
                  <SettingsRow label={t("preferences.language")}>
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
                  </SettingsRow>
                </SettingsCard>
              </SettingsSection>
            </>
          )}
          {section === "fonts" && (
            <FontsSection prefs={prefs} onPrefsChange={onPrefsChange} />
          )}
          {section === "this-agent" && <ThisAgentSection />}
          {section === "all-agents" && <AllAgentsSection />}
          {section === "models" && <ModelsSection />}
          {section === "data" && (
            <>
              <SettingsSection title={t("preferences.section.location")}>
                <SettingsCard>
                  <Item
                    variant="default"
                    size="sm"
                    className="min-h-[48px] py-2"
                    data-slot="aui_preferences-data-row"
                  >
                    <ItemContent>
                      <ItemTitle>{t("preferences.data.title")}</ItemTitle>
                      {path && (
                        <ItemDescription
                          className={cn(mono, "text-xs break-all")}
                          data-slot="aui_preferences-data-path"
                        >
                          {path}
                        </ItemDescription>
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
                    </ItemActions>
                  </Item>
                </SettingsCard>
                {dataError && (
                  <p className="text-destructive text-xs">
                    {t(
                      dataError === "invalid"
                        ? "preferences.data.invalid"
                        : "preferences.data.saveFailed",
                    )}
                  </p>
                )}
              </SettingsSection>
              <SettingsSection title={t("preferences.section.backup")}>
                <SettingsCard>
                  <SettingsRow label={t("preferences.data.exportLabel")}>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void handleExport()}
                      data-slot="aui_preferences-export"
                    >
                      {t("preferences.data.export")}
                    </Button>
                  </SettingsRow>
                </SettingsCard>
              </SettingsSection>
            </>
          )}
          {section === "about" && (
            <>
              <SettingsSection title={t("preferences.section.application")}>
                <SettingsCard>
                  <SettingsRow label="KatCPT">
                    <span className={cn(mono, "text-muted-foreground")}>
                      {t("preferences.demo")}
                    </span>
                  </SettingsRow>
                </SettingsCard>
              </SettingsSection>
              {DEV_BUILD && (
                <SettingsSection title={t("preferences.section.developer")}>
                  <SettingsCard>
                    <SettingsRow
                      label={t("preferences.devMode")}
                      description={t("preferences.devModeHint")}
                    >
                      <Switch
                        checked={prefs.devMode}
                        onCheckedChange={(value) =>
                          onPrefsChange({ ...prefs, devMode: value })
                        }
                        aria-label={t("preferences.devMode")}
                        data-slot="aui_preferences-dev-mode"
                      />
                    </SettingsRow>
                  </SettingsCard>
                </SettingsSection>
              )}
            </>
          )}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
