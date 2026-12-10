/** One shared rule so every catch site reads an unknown cause identically. */
export const errorMessage = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

/** The same cause as an Error; QuickJS dumps arrive as plain message objects. */
export const asError = (cause: unknown): Error =>
  cause instanceof Error
    ? cause
    : new Error(
        cause !== null && typeof cause === "object" && "message" in cause
          ? String((cause as { message: unknown }).message)
          : String(cause),
      );
