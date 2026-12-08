import { createContext } from "react";

/** The agent this chat window is showing. A new session may not have a stored
 * meta yet, so the tools menu falls back to the window rather than the global
 * last-active agent. */
export const ChatAgentContext = createContext<string | undefined>(undefined);
