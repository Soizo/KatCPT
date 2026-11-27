import { useState } from "react";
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

/** Demo agent catalog. */
const AGENTS = [
  { id: "kat", name: "Kat" },
  { id: "scholar", name: "Scholar" },
  { id: "coder", name: "Coder" },
];

/** Sidebar header agent picker: plain-text trigger and menu, stock dropdown-menu. */
export function AgentSelector() {
  const [agentId, setAgentId] = useState(AGENTS[0].id);
  const agent = AGENTS.find((a) => a.id === agentId) ?? AGENTS[0];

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
              value={agentId}
              onValueChange={(value) => setAgentId(value as string)}
            >
              <DropdownMenuLabel>Agents</DropdownMenuLabel>
              {AGENTS.map((a) => (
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
