/** One shared rule so every catch site reads an unknown cause identically. */
export const errorMessage = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);
