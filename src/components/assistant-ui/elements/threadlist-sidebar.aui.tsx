import { useTranslation } from "react-i18next";
import type * as React from "react";
import { MessagesSquare, Settings } from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar";
import { ThreadList } from "@/components/assistant-ui/elements/thread-list.aui";

export function ThreadListSidebar({
  header,
  onSettings,
  profileMenu,
  ...props
}: React.ComponentProps<typeof Sidebar> & {
  /** Replaces the default brand header, e.g. an agent picker. */
  header?: React.ReactNode;
  /** Opens the standalone settings page. */
  onSettings?: () => void;
  /** Profile switcher rendered beside Settings in the footer. */
  profileMenu?: React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <Sidebar {...props}>
      <SidebarHeader className="aui-sidebar-header mb-2 border-b">
        {header ?? (
          <div
            data-slot="aui_sidebar-header-content"
            className="aui-sidebar-header-content flex items-center justify-between"
          >
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  size="lg"
                  render={
                    <a
                      href="https://assistant-ui.com"
                      target="_blank"
                      rel="noopener noreferrer"
                    />
                  }
                >
                  <div
                    data-slot="aui_sidebar-header-icon"
                    className="aui-sidebar-header-icon-wrapper bg-sidebar-primary text-sidebar-primary-foreground flex aspect-square size-8 items-center justify-center rounded-lg"
                  >
                    <MessagesSquare className="aui-sidebar-header-icon size-4" />
                  </div>
                  <div
                    data-slot="aui_sidebar-header-heading"
                    className="aui-sidebar-header-heading me-6 flex flex-col gap-0.5 leading-none"
                  >
                    <span
                      data-slot="aui_sidebar-header-title"
                      className="aui-sidebar-header-title font-semibold"
                    >
                      assistant-ui
                    </span>
                  </div>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </div>
        )}
      </SidebarHeader>
      <SidebarContent className="aui-sidebar-content px-2">
        <ThreadList />
      </SidebarContent>
      {props.collapsible !== "none" && (
        <SidebarRail
          aria-label={t("sidebar.toggle")}
          title={t("sidebar.toggle")}
        />
      )}
      <SidebarFooter className="aui-sidebar-footer border-t">
        {profileMenu ? (
          <div className="flex items-center gap-1">
            <div className="min-w-0 flex-1">{profileMenu}</div>
            <SidebarMenuButton
              tooltip={t("preferences.title")}
              data-slot="aui_sidebar-footer-settings"
              aria-label={t("preferences.title")}
              onClick={onSettings}
              className="h-8 w-8 shrink-0 justify-center p-0"
            >
              <Settings className="aui-sidebar-footer-icon" />
            </SidebarMenuButton>
          </div>
        ) : (
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                tooltip={t("preferences.title")}
                data-slot="aui_sidebar-footer-settings"
                className="aui-sidebar-footer-settings"
                onClick={onSettings}
              >
                <Settings className="aui-sidebar-footer-icon" />
                <span
                  data-slot="aui_sidebar-footer-title"
                  className="aui-sidebar-footer-title"
                >
                  {t("preferences.title")}
                </span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        )}
      </SidebarFooter>
    </Sidebar>
  );
}
