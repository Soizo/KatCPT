import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { SquarePenIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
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
            <span
              data-slot="aui_agent-selector-name"
              className="aui-sidebar-header-title font-semibold group-data-[collapsible=icon]:hidden"
            >
              {agent.name}
            </span>
            <span
              data-slot="aui_agent-selector-initial"
              className="hidden font-semibold group-data-[collapsible=icon]:block"
            >
              {Array.from(agent.name)[0] ?? ""}
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuRadioGroup
              value={agentId}
              onValueChange={(value) => {
                if (value !== agentId) onSelect(value);
              }}
            >
              <DropdownMenuLabel>{t("agents.label")}</DropdownMenuLabel>
              {agents.map((a) => (
                <DropdownMenuRadioItem key={a.id} value={a.id} closeOnClick>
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
