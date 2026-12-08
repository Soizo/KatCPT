import { useSyncExternalStore } from "react";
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

import { focusChatAgent } from "./chat-agents";
import { readAgents, subscribeUserData } from "./user-data";
import { EmojiText } from "./emoji-text";

/** Sidebar header agent picker: plain-text trigger and menu, stock
 * dropdown-menu. Reads the store directly so external reloads and writes
 * from elsewhere show up without a private copy going stale. This window owns
 * the selection; choosing an agent another window already shows focuses that
 * window instead of changing this one. */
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
              <EmojiText text={agent.name} />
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
                if (value === agentId) return;
                void focusChatAgent(value).then((focused) => {
                  if (!focused) onSelect(value);
                });
              }}
            >
              <DropdownMenuLabel>{t("agents.label")}</DropdownMenuLabel>
              {agents.map((a) => (
                <DropdownMenuRadioItem key={a.id} value={a.id} closeOnClick>
                  <EmojiText text={a.name} />
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
