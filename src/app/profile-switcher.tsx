/** Bottom-of-sidebar Profile switcher: switches only this chat window's
 * Profile. Disabled during active generation, compaction or pending
 * question; offers Manage Profiles… into Settings' Profiles page. */

import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { useAuiState } from "@assistant-ui/react";
import { UserRoundIcon } from "lucide-react";
import { AgentAvatar } from "./agent-avatar-view";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarMenu, SidebarMenuItem } from "@/components/ui/sidebar";
import { useCommandRunActive } from "./command-runs";
import { getActivity, subscribeActivity } from "./session-activity";
import { currentProfileId, listProfiles, subscribeUserData } from "./user-data";

export function ProfileSwitcher({
  onSelectProfile,
  onManage,
}: {
  onSelectProfile: (profileId: string) => void;
  onManage: () => void;
}) {
  const { t } = useTranslation();
  const profiles = useSyncExternalStore(subscribeUserData, listProfiles);
  const profileId = useSyncExternalStore(subscribeUserData, currentProfileId);
  const threadRunning = useAuiState((s) => s.thread.isRunning);
  const sessionId = useAuiState(
    (s) => s.threadListItem?.remoteId ?? s.threadListItem?.id,
  );
  const activity = useSyncExternalStore(subscribeActivity, () =>
    getActivity(sessionId),
  );
  const commandRunning = useCommandRunActive(sessionId);
  const switchBusy =
    threadRunning || commandRunning || activity.running || activity.waiting;
  const current = profiles.find((p) => p.id === profileId) ?? profiles[0];

  return (
    <SidebarMenu className="min-w-0 flex-1">
      <SidebarMenuItem className="min-w-0">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                data-slot="aui_profile-switcher-trigger"
                aria-label={t("profile.switch")}
                title={
                  switchBusy
                    ? t("profile.switchBusyTitle")
                    : t("profile.switch")
                }
                className="hover:bg-accent focus-visible:ring-ring flex h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 text-sm outline-none focus-visible:ring-1 disabled:opacity-60"
              />
            }
          >
            {current?.avatar ? (
              <AgentAvatar
                avatar={current.avatar}
                className="size-4 shrink-0"
                dataSlot="aui_profile-avatar"
              />
            ) : (
              <UserRoundIcon className="text-muted-foreground size-3.5 shrink-0" />
            )}
            <span className="min-w-0 flex-1 truncate text-start">
              {current?.name ?? ""}
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="min-w-48">
            <DropdownMenuRadioGroup
              value={profileId}
              onValueChange={(next) => {
                if (!switchBusy && next && next !== profileId)
                  onSelectProfile(next);
              }}
            >
              {profiles.map((p) => (
                <DropdownMenuRadioItem
                  key={p.id}
                  value={p.id}
                  disabled={switchBusy}
                  closeOnClick
                  data-slot={`aui_profile-switch-${p.id}`}
                >
                  <AgentAvatar
                    avatar={p.avatar}
                    className="size-4 shrink-0"
                    dataSlot="aui_profile-avatar"
                  />
                  <span className="min-w-0 flex-1 truncate">{p.name}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onManage} data-slot="aui_profile-manage">
              {t("profile.manage")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
