import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";

import { readAgents, writeAgents } from "./user-data";

/** Sidebar header agent picker: plain-text trigger and menu, stock dropdown-menu. */
export function AgentSelector() {
  const { t } = useTranslation();
  const [agents, setAgents] = useState(readAgents);
  const agent =
    agents.agents.find((a) => a.id === agents.activeAgentId) ??
    agents.agents[0];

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
              {agent.name.charAt(0)}
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuRadioGroup
              value={agents.activeAgentId}
              onValueChange={(value) => {
                const next = { ...agents, activeAgentId: value as string };
                setAgents(next);
                writeAgents(next);
              }}
            >
              <DropdownMenuLabel>{t("agents.label")}</DropdownMenuLabel>
              {agents.agents.map((a) => (
                <DropdownMenuRadioItem key={a.id} value={a.id} closeOnClick>
                  {a.name}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
