/** Window-local active agent. Used for new sessions that do not have a
 * materialized session sidecar yet. */

let currentAgent: string | undefined;

export const currentChatAgent = () => currentAgent;

export const setCurrentChatAgent = (agentId: string) => {
  currentAgent = agentId;
};
