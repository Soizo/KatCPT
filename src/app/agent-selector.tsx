import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { SquarePenIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { readAgents, subscribeUserData } from "./user-data";
import { AgentAvatar } from "./agent-avatar-view";
import { openPreferencesWindow } from "./windows";

/** Sidebar header agent picker: changes the agent in this window. */
export function AgentSelector({
  agentId,
  onSelect,
}: {
  agentId: string;
  onSelect: (agentId: string) => void;
}) {
  const { t } = useTranslation();
  const agents = useSyncExternalStore(
    subscribeUserData,
    () => readAgents().agents,
  );
  const agent = agents.find((a) => a.id === agentId) ?? agents[0];

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <SidebarMenuButton
                tooltip={agent.name}
                data-slot="aui_agent-selector-trigger"
                className="aui-sidebar-header-agent"
              />
            }
          >
            <AgentAvatar
              avatar={agent.avatar}
              name={agent.name}
              className="size-5 group-data-[collapsible=icon]:hidden"
            />
            <span
              data-slot="aui_agent-selector-name"
              className="aui-sidebar-header-title font-semibold group-data-[collapsible=icon]:hidden"
            >
              {agent.name}
            </span>
            <span
              data-slot="aui_agent-selector-initial"
              className="hidden font-semibold group-data-[collapsible=icon]:flex group-data-[collapsible=icon]:justify-center"
            >
              <AgentAvatar avatar={agent.avatar} name={agent.name} />
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuRadioGroup
              value={agentId}
              onValueChange={(value) => {
                if (value !== agentId) onSelect(value);
              }}
            >
              {agents.map((a) => (
                <DropdownMenuRadioItem key={a.id} value={a.id} closeOnClick>
                  <AgentAvatar
                    avatar={a.avatar}
                    name={a.name}
                    className="size-5"
                  />
                  {a.name}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              closeOnClick
              onClick={() =>
                openPreferencesWindow({ section: "agent-edit", agentId })
              }
              data-slot="aui_agent-selector-edit"
            >
              <SquarePenIcon />
              {t("agent.editThis")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
