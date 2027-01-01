import {
  Fragment,
  Suspense,
  lazy,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import { useTranslation } from "react-i18next";
import { getVersion } from "@tauri-apps/api/app";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Field, FieldLabel } from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Check, Copy } from "lucide-react";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { CopyTextButton } from "./copy-text-button";
import { ChoicePicker } from "./choice-picker";
import { SettingHelp } from "./setting-help";
import { AgentsSection } from "./agent-list-section";
import { GeneralSection } from "./general-section";
import { ProfilesSection } from "./profiles-section";
import {
  currentProfileId,
  readUserData,
  setAppearanceFollow,
  switchLocalProfile,
} from "./user-data";
import { ConnectSection } from "./connect-section";
import { FontsSection } from "./fonts-section";
import { ModelsSection } from "./model-list-section";
import { SearchSection } from "./search-section";
import { LicenseNotices } from "./license-notices";

const AgentEditSection = lazy(() =>
  import("./agent-edit-section").then((module) => ({
    default: module.AgentEditSection,
  })),
);
const ModelEditSection = lazy(() =>
  import("./model-edit-section").then((module) => ({
    default: module.ModelEditSection,
  })),
);
const SearchEditSection = lazy(() =>
  import("./search-edit-section").then((module) => ({
    default: module.SearchEditSection,
  })),
);
const GmailEditSection = lazy(() =>
  import("./gmail-edit-section").then((module) => ({
    default: module.GmailEditSection,
  })),
);
const MailEditSection = lazy(() =>
  import("./mail-edit-section").then((module) => ({
    default: module.MailEditSection,
  })),
);
const ServiceAgentsSection = lazy(() =>
  import("./service-agents-section").then((module) => ({
    default: module.ServiceAgentsSection,
  })),
);
import { ShortcutsSection } from "./shortcuts-section";
import { PreferencesSection } from "./preferences-section";
import {
  initialPreferencesNav,
  parentSection,
  selectNavItem,
  visitSection,
} from "./preferences-nav";
import { NAV, PreferencesSidebar, type SectionId } from "./preferences-sidebar";
import { SidebarResizeHandle } from "./sidebar-resize-handle";
import { clampSidebarWidth } from "./sidebar-width";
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

/** Child pages have breadcrumb labels but no sidebar row of their own. */
const CHILD_PAGE_KEYS: Partial<Record<SectionId, string>> = {
  "agent-edit": "preferences.item.agentEdit",
  "model-edit": "preferences.item.modelEdit",
  "search-edit": "preferences.item.searchEdit",
  "gmail-edit": "preferences.item.gmailEdit",
  "mail-edit": "preferences.item.mailEdit",
  licenses: "preferences.item.licenses",
};

/** The project's public repository, linked from About. */
const KATCPT_REPO_URL = "https://github.com/Soizo/KatCPT";

const sectionKey = (id: SectionId) =>
  NAV.flatMap((group) => group.items).find((item) => item.id === id)
    ?.labelKey ??
  CHILD_PAGE_KEYS[id] ??
  id;

/** Standalone preferences view: sidebar nav left, sections right. */
export function PreferencesPage({
  prefs,
  onPrefsChange,
  initialSection,
  initialAgentEditId,
}: {
  prefs: Prefs;
  onPrefsChange: (prefs: Prefs) => void;
  initialSection?: SectionId;
  initialAgentEditId?: string;
}) {
  const { t } = useTranslation();
  const [nav, setNav] = useState(() =>
    initialSection
      ? visitSection(initialPreferencesNav, initialSection)
      : initialPreferencesNav,
  );
  const section = nav.section;
  const visit = (id: SectionId) =>
    setNav((current) => visitSection(current, id));
  const select = (id: SectionId) =>
    setNav((current) => selectNavItem(current, id));
  const [agentEditId, setAgentEditId] = useState<string | null>(
    initialAgentEditId ?? null,
  );
  const [modelEditId, setModelEditId] = useState<string | null>(null);
  const [searchEditId, setSearchEditId] = useState<string | null>(null);
  const [gmailEditId, setGmailEditId] = useState<string | null>(null);
  const [mailEditId, setMailEditId] = useState<string | null>(null);
  const [path, setPath] = useState("");
  const [pathCopied, setPathCopied] = useState(false);
  const pathCopyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (pathCopyTimer.current !== null) clearTimeout(pathCopyTimer.current);
    },
    [],
  );
  const copyDataPath = async () => {
    if (!path) return;
    try {
      await navigator.clipboard.writeText(path);
      setPathCopied(true);
      if (pathCopyTimer.current !== null) clearTimeout(pathCopyTimer.current);
      pathCopyTimer.current = setTimeout(() => setPathCopied(false), 1600);
    } catch (cause) {
      console.error("[preferences] path copy failed", cause);
    }
  };
  const [version, setVersion] = useState("");
  const [exportError, setExportError] = useState<string | null>(null);
  const isFollowingAppearance = Boolean(prefs.appearanceSourceId);
  const pagePath = t(sectionKey(section));
  const trail: SectionId[] =
    section === "agent-edit"
      ? ["agents", "agent-edit"]
      : section === "model-edit"
        ? ["models", "model-edit"]
        : section === "search-edit"
          ? ["search", "search-edit"]
          : section === "gmail-edit"
            ? ["connect", "gmail-edit"]
            : section === "mail-edit"
              ? ["connect", "mail-edit"]
              : section === "licenses"
                ? ["about", "licenses"]
                : [section];
  // Live store flags: a broken file or a failed write shows up immediately.
  const dataError = useSyncExternalStore(subscribeUserData, () =>
    userDataLoadFailed() ? "invalid" : userDataSaveFailed() ? "save" : null,
  );

  const targetProfileId = useSyncExternalStore(
    subscribeUserData,
    currentProfileId,
  );
  const profiles = useSyncExternalStore(
    subscribeUserData,
    () => readUserData().profiles,
  );
  const resetChildSelections = () => {
    setAgentEditId(null);
    setModelEditId(null);
    setSearchEditId(null);
    setGmailEditId(null);
    setMailEditId(null);
  };
  const changeTargetProfile = (id: string) => {
    if (switchLocalProfile(id)) resetChildSelections();
  };

  useEffect(() => {
    const unlisten = listen<{
      profileId?: string;
      section?: string;
      agentId?: string;
    }>("katcpt:preferences-open", (event) => {
      const payload = event.payload;
      if (!payload) return;
      if (payload.profileId && switchLocalProfile(payload.profileId)) {
        setAgentEditId(null);
        setModelEditId(null);
        setSearchEditId(null);
        setGmailEditId(null);
        setMailEditId(null);
      }
      if (payload.agentId) setAgentEditId(payload.agentId);
      const nextSection = payload.section as SectionId | undefined;
      if (nextSection) {
        setNav((current) => visitSection(current, nextSection));
      }
    }).catch(() => () => {});
    return () => {
      void unlisten.then((fn) => fn()).catch(() => {});
    };
  }, []);

  useEffect(() => {
    void userDataPath()
      .then(setPath)
      .catch(() => {});
    void getVersion()
      .then(setVersion)
      .catch(() => {});
  }, []);

  /** Re-read the file the user may have edited; store flags drive the UI. */
  const handleReload = () => {
    void reloadUserData().catch(() => {});
  };

  /** Export is a backup copy; the live file stays the source of truth. */
  const handleExport = async () => {
    setExportError(null);
    try {
      const target = await save({
        defaultPath: "katcpt-user-data.yaml",
        filters: [{ name: "YAML", extensions: ["yaml", "yml"] }],
      });
      if (target)
        await invoke("write_export", {
          path: target,
          contents: await exportUserData(),
        });
    } catch {
      setExportError(t("preferences.data.exportFailed"));
    }
  };

  return (
    <SidebarProvider
      data-slot="aui_preferences-page"
      className="h-dvh min-h-0"
      style={
        {
          "--sidebar-width": `${clampSidebarWidth(prefs.sidebarWidth)}px`,
        } as CSSProperties
      }
    >
      <PreferencesSidebar section={parentSection(section)} onSelect={select} />
      <SidebarResizeHandle />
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
          <SidebarTrigger
            aria-label={t("sidebar.toggle")}
            className="text-muted-foreground shrink-0"
          />
          <h1 data-slot="aui_preferences-page-title" className="sr-only">
            {pagePath}
          </h1>
          <nav
            aria-label={t("preferences.breadcrumb")}
            data-slot="aui_preferences-path"
            className="flex min-w-0 items-center gap-1"
          >
            {trail.map((item, index) => {
              const label = t(sectionKey(item));
              const current = index === trail.length - 1;
              return (
                <Fragment key={item}>
                  {index > 0 && (
                    <span aria-hidden="true" className="text-muted-foreground">
                      &gt;
                    </span>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={current}
                    aria-current={current ? "page" : undefined}
                    data-slot="aui_preferences-page-path"
                    className="h-7 max-w-64 px-2 font-normal disabled:opacity-100"
                    onClick={current ? undefined : () => visit(item)}
                  >
                    <span className="truncate">{label}</span>
                  </Button>
                </Fragment>
              );
            })}
          </nav>
          <div className="ms-auto flex shrink-0 items-center pe-2">
            <ChoicePicker
              id="aui-preferences-target-profile"
              label={t("profile.target")}
              dataSlot="aui_preferences-target-profile"
              value={targetProfileId}
              items={profiles.map((p) => ({ value: p.id, label: p.name }))}
              onValueChange={changeTargetProfile}
            />
          </div>
        </header>
        <Suspense
          fallback={
            <div
              className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-6 pt-4"
              role="status"
            >
              <span className="sr-only">{t("session.loading")}</span>
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
          }
        >
          <div
            data-slot="aui_preferences-body"
            className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-6 pt-4 pb-6"
          >
            {section === "general" && (
              <GeneralSection
                prefs={prefs}
                profiles={profiles}
                targetProfileId={targetProfileId}
                onPrefsChange={onPrefsChange}
                onAppearanceFollowChange={(sourceId) =>
                  setAppearanceFollow(targetProfileId, sourceId)
                }
              />
            )}
            {section === "profiles" && <ProfilesSection />}
            {section === "fonts" && (
              <>
                {isFollowingAppearance && (
                  <SettingHelp helpKey="appearanceFollow" />
                )}
                <fieldset
                  disabled={isFollowingAppearance}
                  className={cn(
                    "m-0 flex flex-col gap-5 border-0 p-0",
                    isFollowingAppearance && "opacity-60",
                  )}
                >
                  <FontsSection prefs={prefs} onPrefsChange={onPrefsChange} />
                </fieldset>
              </>
            )}
            {section === "shortcuts" && (
              <>
                {isFollowingAppearance && (
                  <SettingHelp helpKey="appearanceFollow" />
                )}
                <fieldset
                  disabled={isFollowingAppearance}
                  className={cn(
                    "m-0 flex flex-col gap-5 border-0 p-0",
                    isFollowingAppearance && "opacity-60",
                  )}
                >
                  <ShortcutsSection
                    prefs={prefs}
                    onPrefsChange={onPrefsChange}
                  />
                </fieldset>
              </>
            )}
            {section === "agent-edit" && (
              <AgentEditSection
                activeAgentId={agentEditId}
                onSelect={setAgentEditId}
              />
            )}
            {section === "agents" && (
              <AgentsSection
                onEdit={(agentId) => {
                  setAgentEditId(agentId);
                  visit("agent-edit");
                }}
              />
            )}
            {section === "model-edit" && (
              <ModelEditSection
                selectedId={modelEditId}
                onSelect={setModelEditId}
              />
            )}
            {section === "models" && (
              <ModelsSection
                onEdit={(providerId) => {
                  setModelEditId(providerId);
                  visit("model-edit");
                }}
              />
            )}
            {section === "search-edit" && (
              <SearchEditSection
                selectedId={searchEditId}
                onSelect={setSearchEditId}
              />
            )}
            {section === "search" && (
              <SearchSection
                onEdit={(sourceId) => {
                  setSearchEditId(sourceId);
                  visit("search-edit");
                }}
              />
            )}
            {section === "connect" && (
              <ConnectSection
                onEditGmail={(accountId) => {
                  setGmailEditId(accountId);
                  visit("gmail-edit");
                }}
                onEditMail={(accountId) => {
                  setMailEditId(accountId);
                  visit("mail-edit");
                }}
              />
            )}
            {section === "gmail-edit" && (
              <GmailEditSection
                selectedId={gmailEditId}
                onSelect={setGmailEditId}
              />
            )}
            {section === "mail-edit" && (
              <MailEditSection
                selectedId={mailEditId}
                onSelect={setMailEditId}
              />
            )}
            {section === "services" && <ServiceAgentsSection />}
            {section === "data" && (
              <>
                <PreferencesSection
                  title={t("preferences.section.location")}
                  card
                >
                  <div
                    className="flex flex-col gap-2.5"
                    data-slot="aui_preferences-data-row"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-sm font-medium">
                        {t("preferences.data.title")}
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => void revealUserData()}
                          data-slot="aui_preferences-reveal"
                        >
                          {t("preferences.data.reveal")}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => void handleReload()}
                          data-slot="aui_preferences-reload"
                        >
                          {t("preferences.data.reload")}
                        </Button>
                      </div>
                    </div>
                    <InputGroup className="w-full">
                      <InputGroupInput
                        readOnly
                        value={path || t("preferences.data.title")}
                        aria-label={t("preferences.data.title")}
                        onFocus={(event) => event.currentTarget.select()}
                        className="font-mono text-xs"
                        data-slot="aui_preferences-data-path"
                      />
                      <InputGroupAddon
                        align="inline-end"
                        className="py-0 pr-1.5"
                      >
                        <InputGroupButton
                          size="icon-xs"
                          variant="ghost"
                          type="button"
                          disabled={!path}
                          aria-label={
                            pathCopied ? t("action.copied") : t("action.copy")
                          }
                          title={
                            pathCopied ? t("action.copied") : t("action.copy")
                          }
                          onClick={() => void copyDataPath()}
                          data-slot="aui_preferences-data-copy"
                        >
                          {pathCopied ? <Check /> : <Copy />}
                        </InputGroupButton>
                      </InputGroupAddon>
                    </InputGroup>
                  </div>
                  {dataError && (
                    <p role="alert" className="text-destructive text-xs">
                      {t(
                        dataError === "invalid"
                          ? "preferences.data.invalid"
                          : "preferences.data.saveFailed",
                      )}
                    </p>
                  )}
                </PreferencesSection>
                <PreferencesSection
                  title={t("preferences.section.backup")}
                  card
                >
                  <Field orientation="horizontal" className="justify-between">
                    <FieldLabel>{t("preferences.data.exportLabel")}</FieldLabel>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handleExport()}
                      data-slot="aui_preferences-export"
                    >
                      {t("preferences.data.export")}
                    </Button>
                  </Field>
                  <SettingHelp helpKey="backupScope" />
                  {exportError && (
                    <p role="alert" className="text-destructive text-xs">
                      {exportError}
                    </p>
                  )}
                </PreferencesSection>
              </>
            )}
            {section === "about" && (
              <>
                <PreferencesSection
                  title={t("preferences.section.application")}
                  card
                >
                  <div className="flex flex-col gap-3">
                    <Field orientation="horizontal" className="justify-between">
                      <FieldLabel>KatCPT</FieldLabel>
                      <CopyTextButton
                        text={version}
                        label={version ? `v${version}` : ""}
                        dataSlot="aui_preferences-version"
                      />
                    </Field>
                    <Field orientation="horizontal" className="justify-between">
                      <FieldLabel>{t("preferences.about.github")}</FieldLabel>
                      <a
                        href={KATCPT_REPO_URL}
                        className="text-muted-foreground hover:text-foreground truncate font-mono text-xs hover:underline"
                        data-slot="aui_preferences-github"
                      >
                        {KATCPT_REPO_URL}
                      </a>
                    </Field>
                    <Field orientation="horizontal" className="justify-between">
                      <FieldLabel>{t("preferences.item.licenses")}</FieldLabel>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => visit("licenses")}
                        data-slot="aui_preferences-licenses"
                      >
                        {t("preferences.licenses.view")}
                      </Button>
                    </Field>
                  </div>
                </PreferencesSection>
                <PreferencesSection
                  title={t("preferences.section.developer")}
                  card
                >
                  <Field orientation="horizontal" className="justify-between">
                    <FieldLabel htmlFor="aui-preferences-dev-mode">
                      {t("preferences.devMode")}
                    </FieldLabel>
                    <Switch
                      id="aui-preferences-dev-mode"
                      checked={prefs.devMode}
                      onCheckedChange={(value) =>
                        onPrefsChange({ ...prefs, devMode: value })
                      }
                      data-slot="aui_preferences-dev-mode"
                    />
                  </Field>
                </PreferencesSection>
              </>
            )}
            {section === "licenses" && <LicenseNotices />}
          </div>
        </Suspense>
      </SidebarInset>
    </SidebarProvider>
  );
}
