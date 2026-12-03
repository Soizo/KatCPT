/** Preferences → Agent: two parts — the current agent's identity (name,
 * id, markdown persona) in one card stack, then catalog management. Rows
 * reorder with the standard dnd-kit sortable pattern, click to select
 * (shadcn's selected appearance), and carry a trash that confirms in a
 * stock alert-dialog stating the sessions and bytes about to be lost;
 * the last agent cannot be removed. Official Luma parts throughout. */

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemHeader,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { mono } from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import { DEFAULT_AGENT_TOOLS } from "./defaults";
import { buildModelGroups, ModelPicker } from "./model-selector";
import { readCatalog, subscribeCatalog } from "./model-catalog";
import {
  readAgents,
  readProviders,
  readSessions,
  removeAgent,
  renameAgentId,
  sessionsSize,
  subscribeUserData,
  writeAgents,
  type Agent,
} from "./user-data";
import { EmojiText } from "./emoji-text";

/** Ids ride in session sidecars and YAML; keep them path-safe and unique. */
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const formatBytes = (n: number): string => {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let value = n / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[i]}`;
};

/** One management row: the stock sortable pattern, handle on the grip. */
function SortableAgentRow({
  agent,
  active,
  lastOne,
  onSelect,
  onRemove,
}: {
  agent: Agent;
  active: boolean;
  lastOne: boolean;
  onSelect: (id: string) => void;
  onRemove: (agent: Agent) => void;
}) {
  const { t } = useTranslation();
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: agent.id });
  return (
    <Item
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      variant="outline"
      data-active={active || undefined}
      onClick={() => onSelect(agent.id)}
      className={cn(
        "data-active:bg-sidebar-accent data-active:font-medium data-active:text-sidebar-accent-foreground",
        isDragging && "opacity-50",
      )}
      data-slot="aui_agent-item"
    >
      <ItemMedia>
        <Button
          variant="ghost"
          size="icon-sm"
          className="cursor-grab text-muted-foreground"
          aria-label={t("agent.reorder")}
          {...attributes}
          {...listeners}
          data-slot="aui_agent-grip"
        >
          <GripVertical />
        </Button>
      </ItemMedia>
      <ItemContent>
        <ItemTitle>
          <EmojiText text={agent.name} />
        </ItemTitle>
      </ItemContent>
      <ItemActions>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("agent.remove")}
          disabled={lastOne}
          className="hover:text-destructive"
          onClick={(e) => {
            e.stopPropagation();
            onRemove(agent);
          }}
          data-slot="aui_agent-remove"
        >
          <Trash2 />
        </Button>
      </ItemActions>
    </Item>
  );
}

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
  const [idDraft, setIdDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Agent | null>(null);
  const [loss, setLoss] = useState({ count: 0, size: 0 });
  const current = agents.find((a) => a.id === activeAgentId) ?? agents[0];
  const tools = current.tools ?? DEFAULT_AGENT_TOOLS;
  const providers = useSyncExternalStore(subscribeUserData, readProviders);
  const catalog = useSyncExternalStore(subscribeCatalog, readCatalog);
  const groups = useMemo(
    () => buildModelGroups(providers, catalog, t),
    [providers, catalog, t],
  );

  const sensors = useSensors(
    // A small distance keeps plain clicks selecting, not dragging.
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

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
      agents: [
        ...state.agents,
        {
          id: `agent-${n}`,
          name,
          tools: { ...DEFAULT_AGENT_TOOLS },
        },
      ],
    });
    setNewName("");
  };

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const state = readAgents();
    const from = state.agents.findIndex((a) => a.id === active.id);
    const to = state.agents.findIndex((a) => a.id === over.id);
    if (from < 0 || to < 0) return;
    writeAgents({ ...state, agents: arrayMove(state.agents, from, to) });
  };

  const askRemove = async (agent: Agent) => {
    const sessions = readSessions(agent.id);
    const size = await sessionsSize(
      agent.id,
      sessions.map((s) => s.id),
    ).catch(() => 0);
    setLoss({ count: sessions.length, size });
    setRemoving(agent);
  };

  const remove = async (agent: Agent) => {
    if (readAgents().agents.length <= 1) return;
    await removeAgent(agent.id);
    setRemoving(null);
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
      <Tabs defaultValue="agent" className="gap-4">
        <TabsList className="w-fit">
          <TabsTrigger value="agent">{t("agent.tab.current")}</TabsTrigger>
          <TabsTrigger value="agents">{t("agent.manage")}</TabsTrigger>
        </TabsList>
        <TabsContent value="agent" className="flex flex-col gap-4">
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
              <ItemHeader>
                <ItemTitle>{t("agent.defaultModel")}</ItemTitle>
                <ModelPicker
                  groups={groups}
                  value={current.defaultModel?.value}
                  effort={current.defaultModel?.effort}
                  onValueChange={(value) =>
                    updateAgent(current.id, {
                      defaultModel: {
                        value,
                        ...(current.defaultModel?.effort
                          ? { effort: current.defaultModel.effort }
                          : {}),
                      },
                    })
                  }
                  onEffortChange={(effort) =>
                    updateAgent(current.id, {
                      defaultModel: {
                        value:
                          current.defaultModel?.value ??
                          groups.flatMap((g) => g.models)[0]?.id ??
                          "",
                        effort,
                      },
                    })
                  }
                />
              </ItemHeader>
            </Item>
          </ItemGroup>
          <span className="text-sm font-medium">{t("agent.tools")}</span>
          <ItemGroup>
            <Item variant="outline">
              <ItemContent>
                <ItemTitle>{t("agent.tool.websearch")}</ItemTitle>
                <ItemDescription>
                  {t("agent.tool.websearchHint")}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                <Switch
                  checked={tools.websearch}
                  onCheckedChange={(value) =>
                    updateAgent(current.id, {
                      tools: { ...tools, websearch: value },
                    })
                  }
                  aria-label={t("agent.tool.websearch")}
                  data-slot="aui_agent-tool-websearch"
                />
              </ItemActions>
            </Item>
            <Item variant="outline">
              <ItemContent>
                <ItemTitle>{t("agent.tool.fetch")}</ItemTitle>
                <ItemDescription>{t("agent.tool.fetchHint")}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Switch
                  checked={tools.fetch}
                  onCheckedChange={(value) =>
                    updateAgent(current.id, {
                      tools: { ...tools, fetch: value },
                    })
                  }
                  aria-label={t("agent.tool.fetch")}
                  data-slot="aui_agent-tool-fetch"
                />
              </ItemActions>
            </Item>
          </ItemGroup>
          <ItemGroup>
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
        </TabsContent>
        <TabsContent value="agents" className="flex flex-col gap-4">
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={onDragEnd}
          >
            <SortableContext
              items={agents.map((a) => a.id)}
              strategy={verticalListSortingStrategy}
            >
              <ItemGroup>
                {agents.map((agent) => (
                  <SortableAgentRow
                    key={agent.id}
                    agent={agent}
                    active={agent.id === activeAgentId}
                    lastOne={agents.length <= 1}
                    onSelect={(id) =>
                      writeAgents({ ...readAgents(), activeAgentId: id })
                    }
                    onRemove={(a) => void askRemove(a)}
                  />
                ))}
              </ItemGroup>
            </SortableContext>
          </DndContext>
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
          <AlertDialog
            open={removing !== null}
            onOpenChange={(open) => {
              if (!open) setRemoving(null);
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {t("agent.removeTitle", { name: removing?.name ?? "" })}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {t("agent.removeDescription", {
                    count: loss.count,
                    size: formatBytes(loss.size),
                  })}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("action.cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  onClick={() => removing && void remove(removing)}
                >
                  {t("action.delete")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </TabsContent>
      </Tabs>
    </div>
  );
}
