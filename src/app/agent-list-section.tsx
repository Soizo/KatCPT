/** Preferences → Agents: the catalog page; its row action opens Agent Edit
 * for that one agent. The catalog is an ItemGroup list. */

import { useState, useSyncExternalStore } from "react";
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
import { GripVertical, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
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
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { cn } from "@/lib/utils";
import {
  DEFAULT_AGENT_TOOLS,
  AGENT_TEMPLATES,
  type AgentTemplate,
} from "./defaults";
import { useFieldHistory } from "./field-history";
import { isImeComposing } from "./ime";
import { errorMessage } from "./error-message";
import { ChoicePicker } from "./choice-picker";
import { PreferencesSection } from "./preferences-section";
import { AgentAvatar } from "./agent-avatar-view";
import {
  copyAgentToProfile,
  currentProfileId,
  ensureSessionIndex,
  listProfiles,
  moveAgentToProfile,
  readAgents,
  readSessions,
  removeAgent,
  sessionsSize,
  subscribeUserData,
  writeAgents,
  type Agent,
} from "./user-data";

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
  lastOne,
  moveDisabled,
  onEdit,
  onRemove,
  onTransfer,
}: {
  agent: Agent;
  lastOne: boolean;
  moveDisabled: boolean;
  onEdit: (agent: Agent) => void;
  onRemove: (agent: Agent) => void;
  onTransfer: (agent: Agent, mode: "move" | "copy") => void;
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
      className={cn(isDragging && "opacity-50")}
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
      <AgentAvatar avatar={agent.avatar} name={agent.name} />
      <ItemContent>
        <ItemTitle>
          <span className="truncate">{agent.name}</span>
        </ItemTitle>
      </ItemContent>
      <ItemActions>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("agent.edit")}
          className="text-muted-foreground hover:text-foreground"
          onClick={() => onEdit(agent)}
          data-slot="aui_agent-edit"
        >
          <Pencil />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("action.more")}
                className="text-muted-foreground hover:text-foreground"
                data-slot="aui_agent-more"
              >
                <MoreHorizontal />
              </Button>
            }
          />
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onClick={() => onTransfer(agent, "copy")}
              data-slot="aui_agent-copy-menu"
            >
              {t("agent.copyTo")}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={moveDisabled}
              onClick={() => onTransfer(agent, "move")}
              data-slot="aui_agent-move-menu"
            >
              {t("agent.moveTo")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("agent.remove")}
          disabled={lastOne}
          className="text-muted-foreground hover:text-destructive"
          onClick={() => onRemove(agent)}
          data-slot="aui_agent-remove"
        >
          <Trash2 />
        </Button>
      </ItemActions>
    </Item>
  );
}

export function AgentsSection({
  onEdit,
}: {
  onEdit: (agentId: string) => void;
}) {
  const { t } = useTranslation();
  const agents = useSyncExternalStore(
    subscribeUserData,
    () => readAgents().agents,
  );
  const [newName, setNewName] = useState("");
  const [adding, setAdding] = useState(false);
  const [templateId, setTemplateId] = useState<AgentTemplate["id"]>("default");
  const [removing, setRemoving] = useState<Agent | null>(null);
  const [loss, setLoss] = useState({ count: 0, size: 0 });
  const profiles = useSyncExternalStore(subscribeUserData, listProfiles);
  const [transfer, setTransfer] = useState<{
    mode: "move" | "copy";
    agent: Agent;
    sourceProfileId: string;
  } | null>(null);
  const [transferTarget, setTransferTarget] = useState("");
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);

  const newNameHistory = useFieldHistory(
    "agentList:newName",
    newName,
    setNewName,
  );

  const sensors = useSensors(
    // A small distance keeps plain clicks selecting, not dragging.
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const chooseTemplate = (next: AgentTemplate["id"]) => {
    const previousLabel = t(
      AGENT_TEMPLATES.find((tpl) => tpl.id === templateId)?.labelKey ??
        "agent.template.default",
    );
    setTemplateId(next);
    const tpl = AGENT_TEMPLATES.find((item) => item.id === next);
    // Prefill the template's name only while the field is empty or still holds
    // the previous template's preset label; never overwrite a typed name.
    if (!newName.trim() || newName === previousLabel) {
      setNewName(tpl?.name ?? "");
    }
  };

  const add = () => {
    const name = newName.trim();
    if (!name) return;
    const template = AGENT_TEMPLATES.find((tpl) => tpl.id === templateId);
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
          ...(template?.systemPrompt
            ? { systemPrompt: template.systemPrompt }
            : {}),
          tools: { ...(template?.tools ?? DEFAULT_AGENT_TOOLS) },
        },
      ],
    });
    setNewName("");
    setTemplateId("default");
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

  const transferTargets = transfer
    ? transfer.mode === "move"
      ? profiles.filter((p) => p.id !== transfer.sourceProfileId)
      : profiles
    : [];
  const effectiveTransferTarget = transferTargets.some(
    (p) => p.id === transferTarget,
  )
    ? transferTarget
    : (transferTargets[0]?.id ?? "");

  const openTransfer = (agent: Agent, mode: "move" | "copy") => {
    const sourceProfileId = currentProfileId();
    setTransfer({ mode, agent, sourceProfileId });
    setTransferTarget(
      mode === "move"
        ? (profiles.find((p) => p.id !== sourceProfileId)?.id ?? "")
        : sourceProfileId,
    );
    setTransferError(null);
  };

  const runTransfer = async () => {
    if (!transfer || transferBusy || !effectiveTransferTarget) return;
    setTransferBusy(true);
    setTransferError(null);
    try {
      if (transfer.mode === "move") {
        await moveAgentToProfile(
          transfer.sourceProfileId,
          effectiveTransferTarget,
          transfer.agent.id,
        );
      } else {
        await copyAgentToProfile(
          transfer.sourceProfileId,
          transfer.agent.id,
          effectiveTransferTarget,
        );
      }
      setTransfer(null);
    } catch (cause) {
      setTransferError(errorMessage(cause));
    } finally {
      setTransferBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5" data-slot="aui_agents-section">
      <PreferencesSection
        title={t("preferences.section.agents")}
        action={
          <Button
            variant="ghost"
            size="xs"
            onClick={() => {
              setTemplateId("default");
              setAdding((open) => !open);
            }}
            data-slot="aui_agent-add"
          >
            {t("agent.add")}
          </Button>
        }
      >
        {adding && (
          <div className="flex flex-col gap-2">
            <div
              className="flex flex-wrap items-center gap-1.5"
              data-slot="aui_agent-template-picker"
            >
              {AGENT_TEMPLATES.map((tpl) => (
                <Button
                  key={tpl.id}
                  type="button"
                  variant={templateId === tpl.id ? "default" : "outline"}
                  size="xs"
                  onClick={() => chooseTemplate(tpl.id)}
                  data-slot={`aui_agent-template-${tpl.id}`}
                >
                  {t(tpl.labelKey)}
                </Button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <InputGroup className="max-w-sm">
                <InputGroupInput
                  autoFocus
                  value={newName}
                  {...newNameHistory}
                  aria-label={t("agent.addPlaceholder")}
                  placeholder={t("agent.addPlaceholder")}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !isImeComposing(e)) add();
                    newNameHistory.onKeyDown(e);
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
                  lastOne={agents.length <= 1}
                  moveDisabled={agents.length <= 1 || profiles.length < 2}
                  onEdit={(a) => onEdit(a.id)}
                  onRemove={(a) => void askRemove(a)}
                  onTransfer={openTransfer}
                />
              ))}
            </ItemGroup>
          </SortableContext>
        </DndContext>
        {transfer && (
          <div
            className="flex flex-col gap-2"
            data-slot="aui_agent-transfer-panel"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="truncate text-sm font-medium">
                {transfer.agent.name}
              </span>
              <div className="flex items-center gap-2">
                <ChoicePicker
                  label={t("profile.target")}
                  value={effectiveTransferTarget}
                  items={transferTargets.map((p) => ({
                    value: p.id,
                    label: p.name,
                  }))}
                  onValueChange={setTransferTarget}
                  dataSlot="aui_agent-transfer-target"
                />
                <Button
                  size="sm"
                  disabled={
                    !effectiveTransferTarget ||
                    transferBusy ||
                    (transfer.mode === "move" &&
                      (transferTargets.length === 0 ||
                        (profiles.find((p) => p.id === transfer.sourceProfileId)
                          ?.agents.length ?? 0) <= 1))
                  }
                  onClick={() => void runTransfer()}
                  data-slot="aui_agent-transfer-submit"
                >
                  {transfer.mode === "move"
                    ? t("action.move")
                    : t("action.copy")}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={transferBusy}
                  onClick={() => setTransfer(null)}
                >
                  {t("action.cancel")}
                </Button>
              </div>
            </div>
            {transferError && (
              <p role="alert" className="text-destructive text-xs">
                {transferError}
              </p>
            )}
          </div>
        )}
      </PreferencesSection>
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
