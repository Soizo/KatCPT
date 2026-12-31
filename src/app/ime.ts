/** IME composition guards. While a candidate window is open, Enter (or a
 * 229 keyCode event on WebKit) commits the candidate text (上屏), never a
 * send/save/rename action. */

export type ImKeyEventLike = {
  key: string;
  isComposing?: boolean;
  keyCode?: number;
  nativeEvent?: { isComposing?: boolean; keyCode?: number };
};

export const isImeComposing = (event: ImKeyEventLike): boolean =>
  Boolean(
    event.isComposing ||
    event.nativeEvent?.isComposing ||
    event.keyCode === 229 ||
    event.nativeEvent?.keyCode === 229,
  );

export const isImeEnter = (event: ImKeyEventLike): boolean =>
  event.key === "Enter" && isImeComposing(event);

/** Capture-phase Enter guard installed on `window` in every chat and
 * Preferences webview: stops composing Enter before React root handlers,
 * Lexical handlers or bubble-phase window shortcuts. Never calls
 * `preventDefault`, so the IME's native candidate commit still runs. */
export const installImeEnterGuard = (
  target: Pick<Window, "addEventListener" | "removeEventListener"> = window,
): (() => void) => {
  const onKeyDown = (event: KeyboardEvent) => {
    if (isImeEnter(event)) event.stopPropagation();
  };
  target.addEventListener("keydown", onKeyDown, true);
  return () => target.removeEventListener("keydown", onKeyDown, true);
};
