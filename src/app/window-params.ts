/** A created chat window carries its starting agent and session in the URL:
 * `?new=1` for a fresh conversation, `?session=<id>` to open an existing one,
 * and `?agent=<id>` because each window owns its agent. The main window has
 * none and falls back to the profile's stored active agent and session. */

export type WindowParams = {
  agentId?: string;
  sessionId?: string;
  fresh: boolean;
};

export const readWindowParams = (
  search = typeof window === "undefined" ? "" : window.location.search,
): WindowParams => {
  const params = new URLSearchParams(search);
  const agentId = params.get("agent")?.trim();
  const sessionId = params.get("session")?.trim();
  return {
    ...(agentId ? { agentId } : {}),
    ...(sessionId ? { sessionId } : {}),
    fresh: params.get("new") === "1",
  };
};
