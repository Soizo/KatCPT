/** Preferences → Agent: two parts — the current agent's identity and
 * markdown persona, then catalog management. Rows drag to reorder, click
 * to select (shadcn's selected appearance), carry a pencil that edits the
 * agent id in place and a trash that removes after a confirm click;
 * removing an agent takes its sessions, the last agent cannot be removed.
 * Official Luma parts; edits write straight through the store. */

import { useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { SquarePen, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item";
import { mono } from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import {
  readAgents,
  readSessions,
  removeSession,
  renameAgentId,
  subscribeUserData,
  writeAgents,
  type Agent,
} from "./user-data";

/** Ids ride in session sidecars and YAML; keep them path-safe and unique. */
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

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
  const [dragId, setDragId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [idDraft, setIdDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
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

  const dropOn = (targetId: string) => {
    if (!dragId || dragId === targetId) return;
    const state = readAgents();
    const from = state.agents.findIndex((a) => a.id === dragId);
    const to = state.agents.findIndex((a) => a.id === targetId);
    if (from < 0 || to < 0) return;
    const next = [...state.agents];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    writeAgents({ ...state, agents: next });
  };

  const commitId = async (oldId: string) => {
    if (editingId !== oldId) return;
    const newId = idDraft.trim();
    setEditingId(null);
    if (!newId || newId === oldId) return;
    if (
      !ID_PATTERN.test(newId) ||
      readAgents().agents.some((a) => a.id === newId)
    ) {
      setError(t("agent.idInvalid"));
      return;
    }
    setError(null);
    await renameAgentId(oldId, newId);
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
          <Item
            key={agent.id}
            variant="outline"
            draggable
            data-active={agent.id === activeAgentId || undefined}
            onClick={() =>
              writeAgents({ ...readAgents(), activeAgentId: agent.id })
            }
            onDragStart={(e) => {
              setDragId(agent.id);
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              dropOn(agent.id);
            }}
            onDragEnd={() => setDragId(null)}
            className={cn(
              "cursor-grab data-active:bg-sidebar-accent data-active:font-medium data-active:text-sidebar-accent-foreground",
              dragId === agent.id && "opacity-50",
            )}
            data-slot="aui_agent-item"
          >
            <ItemContent>
              <ItemTitle>
                {editingId === agent.id ? (
                  <Input
                    value={idDraft}
                    autoFocus
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setIdDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void commitId(agent.id);
                      if (e.key === "Escape") setEditingId(null);
                    }}
                    onBlur={() => void commitId(agent.id)}
                    className={cn(mono, "h-7 w-40 text-xs")}
                    aria-label={t("agent.editId")}
                    data-slot="aui_agent-id"
                  />
                ) : (
                  agent.name
                )}
              </ItemTitle>
            </ItemContent>
            <ItemActions>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("agent.editId")}
                onClick={(e) => {
                  e.stopPropagation();
                  setEditingId(agent.id);
                  setIdDraft(agent.id);
                  setError(null);
                }}
                data-slot="aui_agent-edit-id"
              >
                <SquarePen />
              </Button>
              <Button
                variant="ghost"
                size={confirming === agent.id ? "sm" : "icon-sm"}
                aria-label={t("agent.remove")}
                disabled={agents.length <= 1}
                className={
                  confirming === agent.id ? "text-destructive" : undefined
                }
                onClick={(e) => {
                  e.stopPropagation();
                  if (confirming === agent.id) void remove(agent);
                  else setConfirming(agent.id);
                }}
                data-slot="aui_agent-remove"
              >
                {confirming === agent.id ? (
                  t("agent.confirmRemove")
                ) : (
                  <Trash2 />
                )}
              </Button>
            </ItemActions>
          </Item>
        ))}
      </ItemGroup>
      {error && <p className="text-destructive text-xs">{error}</p>}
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
