/** Preferences → Agent: two parts — the current agent's identity (name,
 * id, markdown persona) in one card stack, then catalog management. Rows
 * drag to reorder, click to select (shadcn's selected appearance), and
 * carry a trash that removes after a confirm click; removing an agent
 * takes its sessions, the last agent cannot be removed. Official Luma
 * parts; edits write straight through the store. */

import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemGroup,
  ItemHeader,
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
  const [idDraft, setIdDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const current = agents.find((a) => a.id === activeAgentId) ?? agents[0];

  // The id field commits on blur/Enter, never per keystroke: a rename
  // migrates session sidecars, so half-typed ids must not land.
  useEffect(() => {
    setIdDraft(current.id);
  }, [current.id]);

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

  const commitId = async () => {
    const oldId = current.id;
    const newId = idDraft.trim();
    if (!newId || newId === oldId) {
      setIdDraft(oldId);
      return;
    }
    if (
      !ID_PATTERN.test(newId) ||
      readAgents().agents.some((a) => a.id === newId)
    ) {
      setError(t("agent.idInvalid"));
      setIdDraft(oldId);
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
          <ItemHeader>
            <ItemTitle>{t("agent.name")}</ItemTitle>
            <Input
              value={current.name}
              onChange={(e) =>
                updateAgent(current.id, { name: e.target.value })
              }
              className="w-48"
              data-slot="aui_agent-name"
            />
          </ItemHeader>
          <ItemHeader>
            <ItemTitle>{t("agent.id")}</ItemTitle>
            <Input
              value={idDraft}
              onChange={(e) => setIdDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void commitId();
                if (e.key === "Escape") setIdDraft(current.id);
              }}
              onBlur={() => void commitId()}
              className={cn(mono, "w-48 text-xs")}
              aria-label={t("agent.id")}
              data-slot="aui_agent-id"
            />
          </ItemHeader>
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
      {error && <p className="text-destructive text-xs">{error}</p>}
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
              <ItemTitle>{agent.name}</ItemTitle>
            </ItemContent>
            <ItemActions>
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
