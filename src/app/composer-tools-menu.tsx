/** The Upload & Tools menu's tool switches. Choices belong to the open session:
 * they override the agent's defaults for every later run in that conversation
 * and leave other sessions untouched. */

import { useContext, useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { useAui, useAuiState } from "@assistant-ui/react";
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { ChatAgentContext } from "./chat-agent-context";
import { currentChatAgent } from "./chat-agents";
import {
  currentCapabilities,
  subscribeModelCapabilities,
} from "./model-capabilities";
import {
  clearSessionToolOverrides,
  rememberSessionToolOverrides,
} from "./session-tools";
import {
  DEFAULT_TOOLS,
  effectiveTools,
  normalizeToolOverrides,
  TOOL_DEFINITIONS,
  type ToolId,
  type ToolOverrides,
} from "./tool-registry";
import { readAgents, readSessionMeta, subscribeUserData } from "./user-data";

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
  useEffect(() => {
    setLocal(null);
    if (threadId) clearSessionToolOverrides(threadId);
  }, [custom, threadId]);

  const defaults = agent?.tools ?? DEFAULT_TOOLS;
  const stored = normalizeToolOverrides(custom?.tools);
  const overrides = local ?? stored;
  const effective = effectiveTools(defaults, overrides);
  const disabled = !toolCall;

  const setTool = (id: ToolId, value: boolean) => {
    const next = { ...overrides };
    if (value === defaults[id]) delete next[id];
    else next[id] = value;
    setLocal(next);
    if (!threadId) return;

    rememberSessionToolOverrides(threadId, next);
    const nextCustom: Record<string, unknown> = { ...(custom ?? {}) };
    if (Object.keys(next).length) nextCustom.tools = next;
    else delete nextCustom.tools;
    // The client wrapper handles a failed write; the custom effect above
    // drops the in-memory bridge once the stored value catches up.
    aui.threads.item("main").updateCustom(nextCustom);
  };

  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuLabel>{t("preferences.section.tools")}</DropdownMenuLabel>
        {TOOL_DEFINITIONS.map((tool) => {
          const id = tool.id;
          const checked = effective[id];
          return (
            <DropdownMenuItem
              key={id}
              closeOnClick={false}
              disabled={disabled}
              role="menuitemcheckbox"
              aria-checked={checked}
              data-slot={`aui_composer-tool-${id}`}
              className="justify-between gap-4"
              onClick={() => setTool(id, !checked)}
            >
              <span>{t(tool.labelKey)}</span>
              <Switch
                checked={checked}
                disabled={disabled}
                tabIndex={-1}
                aria-hidden
                className="pointer-events-none"
              />
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuGroup>
    </>
  );
}
