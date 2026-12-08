/** Per-window agent ownership. A chat window registers the agent it shows;
 * the Rust command layer tracks the last focused window so Preferences →
 * Agent Edit has one target and a picker can focus an existing window before
 * changing the current one. */

import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

const LABEL = (() => {
  try {
    return getCurrentWebviewWindow().label;
  } catch {
    return "";
  }
})();

let currentAgent: string | undefined;
let cachedLast: string | undefined;

export const currentChatAgent = () => currentAgent;
export const cachedLastChatAgent = () => cachedLast;

export const setCurrentChatAgent = (agentId: string) => {
  currentAgent = agentId;
};

export const registerChatAgent = (agentId: string): Promise<void> => {
  if (!LABEL) return Promise.resolve();
  return invoke("set_chat_agent", { label: LABEL, agent: agentId })
    .then(() => {})
    .catch(() => {});
};

export const touchChatAgent = () => {
  if (!LABEL) return;
  void invoke("touch_chat_agent", { label: LABEL }).catch(() => {});
};

/** True when another window already owns the agent and was focused. */
export const focusChatAgent = (agentId: string) =>
  invoke<boolean>("focus_chat_agent", { agent: agentId }).catch(() => false);

/** Preferences picks an agent with no window; move the last focused chat. */
export const switchLastChatAgent = (agentId: string) =>
  invoke<boolean>("switch_last_chat_agent", { agent: agentId }).catch(
    () => false,
  );

export const readLastChatAgent = () =>
  invoke<string | null>("last_chat_agent").catch(() => null);

export const primeLastChatAgent = async () => {
  const agentId = await readLastChatAgent();
  if (agentId) cachedLast = agentId;
  return agentId;
};

export const onSwitchChatAgent = (
  handler: (agentId: string) => void,
): Promise<UnlistenFn> =>
  listen<string>("katcpt:switch-agent", (event) => {
    if (event.payload) handler(event.payload);
  }).catch(() => () => {});

export const onActiveChatAgentChange = (
  handler: (agentId: string | null) => void,
): Promise<UnlistenFn> =>
  listen<string | null>("katcpt:active-chat-agent", (event) => {
    cachedLast = event.payload ?? undefined;
    handler(event.payload);
  }).catch(() => () => {});
