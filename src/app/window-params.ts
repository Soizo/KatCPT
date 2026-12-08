/** A created chat window carries its starting session in the URL: `?new=1`
 * for a fresh conversation, `?session=<id>` to open an existing one. The main
 * window has neither and reopens the profile's last active session. */

export type WindowParams = {
  sessionId?: string;
  fresh: boolean;
};

export const readWindowParams = (
  search = typeof window === "undefined" ? "" : window.location.search,
): WindowParams => {
  const params = new URLSearchParams(search);
  const sessionId = params.get("session")?.trim();
  return {
    ...(sessionId ? { sessionId } : {}),
    fresh: params.get("new") === "1",
  };
};
