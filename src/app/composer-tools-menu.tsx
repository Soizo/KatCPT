/** The Upload & Tools menu's tool switches. Choices belong to the open session:
 * they override the agent's defaults for every later run in that conversation
 * and leave other sessions untouched. */

import { useContext, useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { useAui, useAuiState } from "@assistant-ui/react";
import {
  DropdownMenuCheckboxItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { ChatAgentContext } from "./chat-agent-context";
import { currentChatAgent } from "./chat-agents";
import {
  currentCapabilities,
  subscribeModelCapabilities,
} from "./model-capabilities";
import {
  clearSessionToolOverrides,
  rememberSessionDisabledGroups,
  rememberSessionToolOverrides,
} from "./session-tools";
import {
  applyToolGroupMask,
  DEFAULT_TOOLS,
  effectiveTools,
  normalizeDisabledToolGroups,
  normalizeToolOverrides,
  normalizeToolOverridesV2,
  TOOL_DEFINITIONS,
  TOOL_GROUPS,
  type ToolId,
  type ToolOverrides,
} from "./tool-registry";
import { readAgents, readSessionMeta, subscribeUserData } from "./user-data";
import { TOOL_GROUP_ICONS } from "./tool-icons";

export function ComposerToolsMenu() {
  const { t } = useTranslation();
  const aui = useAui();
  const windowAgent = useContext(ChatAgentContext);
  const threadId = useAuiState((state) => state.threadListItem?.id);
  const custom = useAuiState((state) => state.threadListItem?.custom);
  const toolCall = useSyncExternalStore(
    subscribeModelCapabilities,
    () => currentCapabilities().toolCall,
  );
  const agent = useSyncExternalStore(subscribeUserData, () => {
    const state = readAgents();
    const sessionAgent = threadId
      ? readSessionMeta(threadId)?.agentId
      : undefined;
    const agentId =
      sessionAgent ?? windowAgent ?? currentChatAgent() ?? state.activeAgentId;
    return state.agents.find((entry) => entry.id === agentId);
  });
  // The write to the thread list is asynchronous; keep the switch's choice
  // visible until the stored custom object catches up.
  const [local, setLocal] = useState<ToolOverrides | null>(null);
  const [localGroups, setLocalGroups] = useState<string[] | null>(null);
  useEffect(() => {
    setLocal(null);
    setLocalGroups(null);
    if (threadId) clearSessionToolOverrides(threadId);
  }, [custom, threadId]);

  const defaults = agent?.tools ?? DEFAULT_TOOLS;
  const stored =
    custom?.toolOverridesV2 !== undefined
      ? normalizeToolOverridesV2(custom.toolOverridesV2)
      : normalizeToolOverrides(custom?.tools);
  const overrides = local ?? stored;
  const individual = effectiveTools(defaults, overrides);
  const storedGroups = Array.isArray(custom?.disabledToolGroups)
    ? normalizeDisabledToolGroups(custom.disabledToolGroups)
    : (agent?.disabledToolGroups ?? []);
  const disabledGroups = localGroups ?? storedGroups;
  const effective = applyToolGroupMask(individual, disabledGroups);
  const disabled = !toolCall;

  const persist = (
    next: ToolOverrides,
    nextDisabledGroups: string[],
    nextGroup?: { id: string; active: boolean },
  ) => {
    setLocal(next);
    if (nextGroup) {
      setLocalGroups(nextDisabledGroups);
      if (threadId) {
        rememberSessionDisabledGroups(threadId, nextDisabledGroups);
      }
    }
    if (!threadId) return;

    rememberSessionToolOverrides(threadId, next);
    const nextCustom: Record<string, unknown> = { ...(custom ?? {}) };
    delete nextCustom.tools;
    if (Object.keys(next).length) nextCustom.toolOverridesV2 = next;
    else delete nextCustom.toolOverridesV2;
    if (nextGroup) nextCustom.disabledToolGroups = nextDisabledGroups;
    // The client wrapper handles a failed write; the custom effect above
    // drops the in-memory bridge once the stored value catches up.
    aui.threads.item("main").updateCustom(nextCustom);
  };

  const setTool = (id: ToolId, value: boolean) => {
    // Re-base legacy-expanded or stored entries on current agent defaults so
    // the V2 map only carries real differences and never loses overrides.
    const next: ToolOverrides = {};
    for (const [key, entry] of Object.entries(overrides)) {
      const toolId = key as ToolId;
      if (typeof entry === "boolean" && entry !== defaults[toolId])
        next[toolId] = entry;
    }
    if (value === defaults[id]) delete next[id];
    else next[id] = value;
    persist(next, disabledGroups);
  };

  const setGroupActive = (groupId: string, active: boolean) => {
    const nextGroups = active
      ? disabledGroups.filter((id) => id !== groupId)
      : [...new Set([...disabledGroups, groupId])];
    persist(overrides, nextGroups, { id: groupId, active });
  };

  const enabledCount = TOOL_DEFINITIONS.filter(
    (tool) => effective[tool.id],
  ).length;

  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuSub>
        <DropdownMenuSubTrigger
          disabled={disabled}
          data-slot="aui_composer-tools-subtrigger"
        >
          {t("preferences.section.tools")}
          <span className="text-muted-foreground text-xs tabular-nums">
            {enabledCount}/{TOOL_DEFINITIONS.length}
          </span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {TOOL_GROUPS.map((group) => {
            const GroupIcon = TOOL_GROUP_ICONS[group.id];
            const groupActive = !disabledGroups.includes(group.id);
            const groupOn = group.tools.filter((id) => individual[id]).length;
            return (
              <DropdownMenuSub key={group.id}>
                <DropdownMenuSubTrigger
                  data-slot={`aui_composer-tool-group-${group.id}`}
                >
                  <GroupIcon className="text-muted-foreground" />
                  {t(group.labelKey)}
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {groupOn}/{group.tools.length}
                  </span>
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  <DropdownMenuCheckboxItem
                    checked={groupActive}
                    onCheckedChange={(value) =>
                      setGroupActive(group.id, value === true)
                    }
                    closeOnClick={false}
                    disabled={disabled}
                    data-slot={`aui_composer-tool-group-all-${group.id}`}
                  >
                    {t("agent.toolGroupAll")}
                  </DropdownMenuCheckboxItem>
                  <DropdownMenuSeparator />
                  {group.tools.map((id) => {
                    const checked = individual[id];
                    const labelKey = TOOL_DEFINITIONS.find(
                      (item) => item.id === id,
                    )!.labelKey;
                    return (
                      <DropdownMenuCheckboxItem
                        key={id}
                        checked={checked}
                        onCheckedChange={(value) => setTool(id, value === true)}
                        closeOnClick={false}
                        disabled={disabled}
                        data-slot={`aui_composer-tool-${id}`}
                      >
                        {t(labelKey)}
                      </DropdownMenuCheckboxItem>
                    );
                  })}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            );
          })}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  );
}
