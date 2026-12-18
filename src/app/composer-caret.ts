/** Resolve where the caret should land in a session's draft: a session never
 *  edited in this run goes to the end of its draft, and a remembered offset
 *  clamps to the current draft length. */
export const resolveCaretOffset = (
  saved: number | undefined,
  draftLength: number,
): number => {
  const length = Math.max(0, draftLength);
  if (saved === undefined) return length;
  return Math.min(Math.max(0, saved), length);
};
