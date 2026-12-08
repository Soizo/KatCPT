/** Preferences → This Agent and All Agents. This Agent edits the
 * most recently focused chat window's agent, picked from a selector at the
 * top; All Agents is the separate catalog page. Form rows use Field; the
 * catalog is an ItemGroup list. */

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { focusChatAgent, switchLastChatAgent } from "./chat-agents";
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
import { Check, ChevronDown, GripVertical, Trash2 } from "lucide-react";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Field,
  FieldContent,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { mono } from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import { DEFAULT_AGENT_CONNECTORS, DEFAULT_AGENT_TOOLS } from "./defaults";
import { buildModelGroups, ModelPicker } from "./model-selector";
import { readCatalog, subscribeCatalog } from "./model-catalog";
import {
  ensureSessionIndex,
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

export function ThisAgentSection({ activeAgentId }: { activeAgentId: string }) {
  const { t } = useTranslation();
  // Select stable slices: readAgents builds a fresh object each call, which
  // useSyncExternalStore would loop on.
  const agents = useSyncExternalStore(
    subscribeUserData,
    () => readAgents().agents,
  );
  const [idDraft, setIdDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const current = agents.find((a) => a.id === activeAgentId) ?? agents[0];
  const tools = current.tools ?? DEFAULT_AGENT_TOOLS;
  const connectors = current.connectors ?? DEFAULT_AGENT_CONNECTORS;
  const providers = useSyncExternalStore(subscribeUserData, readProviders);
  const catalog = useSyncExternalStore(subscribeCatalog, readCatalog);
  const groups = useMemo(
    () => buildModelGroups(providers, catalog, t),
    [providers, catalog, t],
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

  const selectAgent = (id: string) => {
    if (id === activeAgentId) return;
    void focusChatAgent(id).then((focused) => {
      if (focused) return;
      // No window owns the agent: move the last focused chat window there.
      void switchLastChatAgent(id).then((switched) => {
        if (switched) return;
        // No chat window at all: remember it for the next launch window.
        const state = readAgents();
        if (state.agents.some((agent) => agent.id === id))
          writeAgents({ ...state, activeAgentId: id });
      });
    });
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
    <div className="flex flex-col gap-5" data-slot="aui_this-agent-section">
      <FieldSet className="gap-3">
        <FieldLegend>{t("preferences.section.agent")}</FieldLegend>
        <FieldGroup className="gap-3">
          <Field orientation="horizontal">
            <FieldContent>
              <FieldTitle>{t("agent.current")}</FieldTitle>
            </FieldContent>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="sm"
                    className="max-w-64"
                    aria-label={t("agent.current")}
                    data-slot="aui_agent-current-trigger"
                  />
                }
              >
                <span className="min-w-0 truncate">
                  <EmojiText text={current.name} />
                </span>
                <ChevronDown className="text-muted-foreground shrink-0" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuRadioGroup
                  value={current.id}
                  onValueChange={selectAgent}
                >
                  {agents.map((agent) => (
                    <DropdownMenuRadioItem
                      key={agent.id}
                      value={agent.id}
                      closeOnClick
                    >
                      <EmojiText text={agent.name} />
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </Field>
          <Field orientation="horizontal">
            <FieldLabel htmlFor="aui-agent-name">{t("agent.name")}</FieldLabel>
            <Input
              id="aui-agent-name"
              value={current.name}
              onChange={(e) =>
                updateAgent(current.id, { name: e.target.value })
              }
              className="w-full max-w-sm"
              data-slot="aui_agent-name"
            />
          </Field>
          <Field orientation="horizontal">
            <FieldLabel htmlFor="aui-agent-id">{t("agent.id")}</FieldLabel>
            <Input
              id="aui-agent-id"
              value={idDraft}
              onChange={(e) => setIdDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void commitId();
                if (e.key === "Escape") setIdDraft(current.id);
              }}
              onBlur={() => void commitId()}
              className={cn(mono, "w-full max-w-sm text-xs")}
              data-slot="aui_agent-id"
            />
          </Field>
          <Field orientation="horizontal">
            <FieldContent>
              <FieldTitle>{t("agent.defaultModel")}</FieldTitle>
            </FieldContent>
            <ModelPicker
              groups={groups}
              value={current.defaultModel?.value}
              effort={current.defaultModel?.effort ?? ""}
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
                    ...(effort ? { effort } : {}),
                  },
                })
              }
            />
          </Field>
          {error && <p className="text-destructive text-sm">{error}</p>}
        </FieldGroup>
      </FieldSet>

      <FieldSet className="gap-3">
        <FieldLegend>{t("preferences.section.tools")}</FieldLegend>
        <FieldGroup className="gap-3">
          <Field orientation="horizontal" className="justify-between">
            <FieldLabel htmlFor="aui-agent-websearch">
              {t("agent.tool.websearch")}
            </FieldLabel>
            <Switch
              id="aui-agent-websearch"
              checked={tools.websearch}
              onCheckedChange={(value) =>
                updateAgent(current.id, {
                  tools: { ...tools, websearch: value },
                })
              }
              data-slot="aui_agent-tool-websearch"
            />
          </Field>
          <Field orientation="horizontal" className="justify-between">
            <FieldLabel htmlFor="aui-agent-webfetch">
              {t("agent.tool.webfetch")}
            </FieldLabel>
            <Switch
              id="aui-agent-webfetch"
              checked={tools.fetch}
              onCheckedChange={(value) =>
                updateAgent(current.id, {
                  tools: { ...tools, fetch: value },
                })
              }
              data-slot="aui_agent-tool-fetch"
            />
          </Field>
          <Field orientation="horizontal" className="justify-between">
            <FieldLabel htmlFor="aui-agent-python">
              {t("agent.tool.python")}
            </FieldLabel>
            <Switch
              id="aui-agent-python"
              checked={tools.python}
              onCheckedChange={(value) =>
                updateAgent(current.id, {
                  tools: { ...tools, python: value },
                })
              }
              data-slot="aui_agent-tool-python"
            />
          </Field>
        </FieldGroup>
      </FieldSet>

      <FieldSet className="gap-3">
        <FieldLegend>{t("preferences.section.connectors")}</FieldLegend>
        <FieldGroup className="gap-3">
          <Field orientation="horizontal" className="justify-between">
            <FieldLabel htmlFor="aui-agent-github">
              {t("agent.connector.github")}
            </FieldLabel>
            <Switch
              id="aui-agent-github"
              checked={connectors.github}
              onCheckedChange={(value) =>
                updateAgent(current.id, {
                  connectors: { ...connectors, github: value },
                })
              }
              data-slot="aui_agent-connector-github"
            />
          </Field>
        </FieldGroup>
      </FieldSet>

      <FieldSet className="gap-3">
        <FieldLegend>{t("preferences.section.persona")}</FieldLegend>
        <FieldGroup className="gap-3">
          <Field>
            <Textarea
              id="aui-agent-prompt"
              aria-label={t("agent.prompt")}
              value={current.systemPrompt ?? ""}
              onChange={(e) =>
                updateAgent(current.id, {
                  systemPrompt: e.target.value || undefined,
                })
              }
              placeholder={t("agent.promptPlaceholder")}
              className={cn(
                mono,
                "field-sizing-fixed max-h-48 min-h-28 resize-y text-xs",
              )}
              data-slot="aui_agent-prompt"
            />
          </Field>
        </FieldGroup>
      </FieldSet>
    </div>
  );
}

/** One management row: the stock sortable pattern, handle on the grip. */
function SortableAgentRow({
  agent,
  current,
  lastOne,
  onRemove,
}: {
  agent: Agent;
  current: boolean;
  lastOne: boolean;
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
      size="sm"
      data-active={current || undefined}
      className={cn(
        "data-active:bg-sidebar-accent/60",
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
          <span className="truncate">
            <EmojiText text={agent.name} />
          </span>
          {current && (
            <span role="img" aria-label={t("agent.current")}>
              <Check className="text-muted-foreground size-3.5 shrink-0" />
            </span>
          )}
        </ItemTitle>
      </ItemContent>
      <ItemActions>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("agent.remove")}
          disabled={lastOne}
          className="hover:text-destructive"
          onClick={() => onRemove(agent)}
          data-slot="aui_agent-remove"
        >
          <Trash2 />
        </Button>
      </ItemActions>
    </Item>
  );
}

export function AllAgentsSection({ activeAgentId }: { activeAgentId: string }) {
  const { t } = useTranslation();
  const agents = useSyncExternalStore(
    subscribeUserData,
    () => readAgents().agents,
  );
  const [newName, setNewName] = useState("");
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Agent | null>(null);
  const [loss, setLoss] = useState({ count: 0, size: 0 });

  const sensors = useSensors(
    // A small distance keeps plain clicks selecting, not dragging.
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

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
    setAdding(false);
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
    await ensureSessionIndex();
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

  return (
    <div className="flex flex-col gap-5" data-slot="aui_all-agents-section">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-medium">
          {t("preferences.section.agents")}
        </h2>
        <Button
          variant="ghost"
          size="xs"
          onClick={() => setAdding((open) => !open)}
          data-slot="aui_agent-add"
        >
          {t("agent.add")}
        </Button>
      </div>
      {adding && (
        <div className="flex items-center gap-2">
          <InputGroup className="max-w-sm">
            <InputGroupInput
              autoFocus
              value={newName}
              aria-label={t("agent.addPlaceholder")}
              placeholder={t("agent.addPlaceholder")}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") add();
              }}
              data-slot="aui_agent-add-name"
            />
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                size="sm"
                onClick={add}
                disabled={!newName.trim()}
              >
                {t("action.add")}
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setAdding(false);
              setNewName("");
            }}
          >
            {t("action.cancel")}
          </Button>
        </div>
      )}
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
                current={agent.id === activeAgentId}
                lastOne={agents.length <= 1}
                onRemove={(a) => void askRemove(a)}
              />
            ))}
          </ItemGroup>
        </SortableContext>
      </DndContext>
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
    </div>
  );
}
