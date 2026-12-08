/** The settings window's root. Deliberately outside App: the preferences
 * entry imports this module alone, so its webview never parses the chat
 * runtime, transcript elements or highlighter bundles. */

import { useEffect, useState, useSyncExternalStore } from "react";
import { onActiveChatAgentChange, primeLastChatAgent } from "./chat-agents";
import { PreferencesPage } from "./preferences-page";
import { useWindowEffects } from "./window-effects";
import {
  readAgents,
  readPrefs,
  subscribeUserData,
  writePrefs,
} from "./user-data";

/** This Agent follows the most recently focused chat window; with no chat
 * window it falls back to the launch window's stored agent. */
export function PreferencesApp() {
  const prefs = useSyncExternalStore(subscribeUserData, readPrefs);
  const agents = useSyncExternalStore(
    subscribeUserData,
    () => readAgents().agents,
  );
  const [lastAgent, setLastAgent] = useState<string | null>(null);
  useWindowEffects(prefs);

  useEffect(() => {
    let disposed = false;
    let unlisten = () => {};
    void primeLastChatAgent().then((agentId) => {
      if (!disposed && agentId) setLastAgent(agentId);
    });
    void onActiveChatAgentChange((agentId) => {
      if (!disposed) setLastAgent(agentId);
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    });
    return () => {
      disposed = true;
      unlisten();
    };
  }, []);

  const stored = readAgents().activeAgentId;
  const thisAgentId =
    (lastAgent && agents.some((agent) => agent.id === lastAgent)
      ? lastAgent
      : undefined) ??
    (agents.some((agent) => agent.id === stored) ? stored : agents[0]?.id) ??
    "";

  return (
    <PreferencesPage
      prefs={prefs}
      thisAgentId={thisAgentId}
      onPrefsChange={writePrefs}
    />
  );
}
