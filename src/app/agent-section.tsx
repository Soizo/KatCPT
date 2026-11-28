/** Preferences → Agent: two parts — the current agent's identity and
 * markdown persona, then catalog management (use, add, remove). Removing
 * an agent takes its sessions with it; the last agent cannot be removed.
 * Official Luma parts; edits write straight through the store. */

import { useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item";
import { mono } from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import {
  readAgents,
  readSessions,
  removeSession,
  subscribeUserData,
  writeAgents,
  type Agent,
} from "./user-data";

export function AgentSection() {
  const { t } = useTranslation();
  // Select stable slices: readAgents builds a fresh object each call, which
  // useSyncExternalStore would loop on.
  const agents = useSyncExternalStore(
    subscribeUserData,
    () => readAgents().agents,
  );
  const activeAgentId = useSyncExternalStore(
    subscribeUserData,
    () => readAgents().activeAgentId,
  );
  const [newName, setNewName] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);
  const current = agents.find((a) => a.id === activeAgentId) ?? agents[0];

  // Read the live store so a write never lands on a stale render.
  const updateAgent = (id: string, patch: Partial<Agent>) => {
    const state = readAgents();
    writeAgents({
      ...state,
      agents: state.agents.map((a) => (a.id === id ? { ...a, ...patch } : a)),
    });
  };

  const add = () => {
    const name = newName.trim();
    if (!name) return;
    const state = readAgents();
    let n = 1;
    while (state.agents.some((a) => a.id === `agent-${n}`)) n++;
    writeAgents({
      ...state,
      agents: [...state.agents, { id: `agent-${n}`, name }],
    });
    setNewName("");
  };

  const remove = async (agent: Agent) => {
    const state = readAgents();
    if (state.agents.length <= 1) return;
    const rest = state.agents.filter((a) => a.id !== agent.id);
    writeAgents({
      agents: rest,
      activeAgentId:
        state.activeAgentId === agent.id ? rest[0].id : state.activeAgentId,
    });
    for (const session of readSessions(agent.id))
      await removeSession(session.id);
    setConfirming(null);
  };

  return (
    <div className="flex flex-col gap-4" data-slot="aui_agent-section">
      <span className="text-sm font-medium">{t("agent.current")}</span>
      <ItemGroup>
        <Item variant="outline">
          <ItemContent>
            <ItemTitle>{t("agent.name")}</ItemTitle>
          </ItemContent>
          <ItemActions>
            <Input
              value={current.name}
              onChange={(e) =>
                updateAgent(current.id, { name: e.target.value })
              }
              className="w-48"
              data-slot="aui_agent-name"
            />
          </ItemActions>
        </Item>
        <Item variant="outline">
          <ItemContent>
            <ItemTitle>{t("agent.prompt")}</ItemTitle>
            <ItemDescription>{t("agent.promptHint")}</ItemDescription>
            <Textarea
              value={current.systemPrompt ?? ""}
              onChange={(e) =>
                updateAgent(current.id, {
                  systemPrompt: e.target.value || undefined,
                })
              }
              placeholder={t("agent.promptPlaceholder")}
              className={cn(mono, "mt-2 min-h-32 text-xs")}
              data-slot="aui_agent-prompt"
            />
          </ItemContent>
        </Item>
      </ItemGroup>
      <span className="text-sm font-medium">{t("agent.manage")}</span>
      <ItemGroup>
        {agents.map((agent) => (
          <Item key={agent.id} variant="outline">
            <ItemContent>
              <ItemTitle>{agent.name}</ItemTitle>
              <ItemDescription className={cn(mono, "text-xs")}>
                {agent.id}
              </ItemDescription>
            </ItemContent>
            <ItemActions>
              {agent.id === activeAgentId ? (
                <span className={cn(mono, "text-muted-foreground text-xs")}>
                  {t("agent.active")}
                </span>
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    writeAgents({ ...readAgents(), activeAgentId: agent.id })
                  }
                  data-slot="aui_agent-use"
                >
                  {t("agent.use")}
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                disabled={agents.length <= 1}
                onClick={() =>
                  confirming === agent.id
                    ? void remove(agent)
                    : setConfirming(agent.id)
                }
                data-slot="aui_agent-remove"
              >
                {confirming === agent.id
                  ? t("agent.confirmRemove")
                  : t("agent.remove")}
              </Button>
            </ItemActions>
          </Item>
        ))}
      </ItemGroup>
      <div className="flex gap-2">
        <Input
          value={newName}
          placeholder={t("agent.addPlaceholder")}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") add();
          }}
          data-slot="aui_agent-add-name"
        />
        <Button
          variant="ghost"
          size="sm"
          onClick={add}
          disabled={!newName.trim()}
          data-slot="aui_agent-add"
        >
          {t("agent.add")}
        </Button>
      </div>
    </div>
  );
}
