/** Pure geometry and hysteresis rules for the chat sidebar drag-resize handle.
 * Kept free of React and storage so bounds, collapse and re-expand thresholds
 * are unit-testable without a DOM. */

export const SIDEBAR_DEFAULT_WIDTH = 256;
export const SIDEBAR_MIN_WIDTH = SIDEBAR_DEFAULT_WIDTH;
export const SIDEBAR_MAX_WIDTH = 480;
/** Raw pointer width (px from window's left edge) below which an expanded
 * sidebar snaps closed during a drag. Must be dragged near the left edge. */
export const SIDEBAR_COLLAPSE_WIDTH = 80;

export type SidebarDragPreview = {
  open: boolean;
  cssWidth: number;
};

/** Clamps a stored or committed expanded width to [min, max] in whole px. */
export const clampSidebarWidth = (value: unknown): number => {
  const n =
    typeof value === "number" && Number.isFinite(value)
      ? value
      : SIDEBAR_DEFAULT_WIDTH;
  return Math.min(
    SIDEBAR_MAX_WIDTH,
    Math.max(SIDEBAR_MIN_WIDTH, Math.round(n)),
  );
};

/** One pointer-move step in an ongoing drag (before button release).
 * `rawWidth` is the unclamped desired width from pointer delta.
 * Hysteresis: open collapses only below COLLAPSE_WIDTH (80); once collapsed
 * inside this same drag it stays collapsed until the pointer returns to at
 * least MIN_WIDTH (256, the default minimum width). cssWidth is the live
 * preview width applied to `--sidebar-width` so the panel edge tracks the
 * pointer smoothly into the collapse zone. */
export const stepSidebarDrag = (
  currentlyOpen: boolean,
  rawWidth: number,
): SidebarDragPreview => {
  const cssWidth = Math.min(
    SIDEBAR_MAX_WIDTH,
    Math.max(24, Math.round(rawWidth)),
  );
  if (currentlyOpen) {
    return rawWidth < SIDEBAR_COLLAPSE_WIDTH
      ? { open: false, cssWidth }
      : { open: true, cssWidth };
  }
  return rawWidth >= SIDEBAR_MIN_WIDTH
    ? { open: true, cssWidth }
    : { open: false, cssWidth };
};

/** Final committed state on pointer release. Expanded width snaps into
 * [MIN_WIDTH, MAX_WIDTH]; collapsing preserves the prior committed expanded
 * width so reopening via the toolbar button restores that width. */
export const commitSidebarDrag = (
  preview: SidebarDragPreview,
  committedWidth: number,
): { open: boolean; width: number } => ({
  open: preview.open,
  width: preview.open
    ? clampSidebarWidth(preview.cssWidth)
    : clampSidebarWidth(committedWidth),
});
