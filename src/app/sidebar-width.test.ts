import { describe, expect, it } from "vitest";
import {
  clampSidebarWidth,
  commitSidebarDrag,
  SIDEBAR_COLLAPSE_WIDTH,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  stepSidebarDrag,
} from "./sidebar-width";

describe("sidebar drag-resize hysteresis", () => {
  it("clamps stored and committed widths to [min, max] with default fallback", () => {
    expect(clampSidebarWidth(undefined)).toBe(SIDEBAR_DEFAULT_WIDTH);
    expect(clampSidebarWidth(Number.NaN)).toBe(SIDEBAR_DEFAULT_WIDTH);
    expect(clampSidebarWidth("300")).toBe(SIDEBAR_DEFAULT_WIDTH);
    expect(clampSidebarWidth(100)).toBe(SIDEBAR_MIN_WIDTH);
    expect(clampSidebarWidth(999)).toBe(SIDEBAR_MAX_WIDTH);
    expect(clampSidebarWidth(301.6)).toBe(302);
    expect(SIDEBAR_MIN_WIDTH).toBe(SIDEBAR_DEFAULT_WIDTH);
  });

  it("follows pointer between min and max and clamps outward drags", () => {
    expect(stepSidebarDrag(true, 320)).toEqual({ open: true, cssWidth: 320 });
    expect(stepSidebarDrag(true, 900)).toEqual({
      open: true,
      cssWidth: SIDEBAR_MAX_WIDTH,
    });
    expect(commitSidebarDrag({ open: true, cssWidth: 410 }, 320)).toEqual({
      open: true,
      width: 410,
    });
  });

  it("collapses only near the left edge and reopens mid-drag only at min width", () => {
    // Below min width but above the collapse line the panel holds steady at
    // minimum width (never tracks the narrower mouse position), until the
    // pointer reaches the full-collapse zone near the left edge.
    for (const raw of [
      SIDEBAR_COLLAPSE_WIDTH,
      120,
      SIDEBAR_MIN_WIDTH - 40,
      SIDEBAR_MIN_WIDTH - 1,
    ]) {
      expect(stepSidebarDrag(true, raw)).toEqual({
        open: true,
        cssWidth: SIDEBAR_MIN_WIDTH,
      });
    }

    const collapsed = stepSidebarDrag(true, SIDEBAR_COLLAPSE_WIDTH - 1);
    expect(collapsed).toEqual({
      open: false,
      cssWidth: SIDEBAR_MIN_WIDTH,
    });

    // Releasing while collapsed stays collapsed and keeps prior width for
    // button-reopen instead of restoring a tiny width.
    expect(commitSidebarDrag(collapsed, 340)).toEqual({
      open: false,
      width: 340,
    });

    // Before pointer release, dragging back into the gap between collapse
    // and min width stays collapsed (no flicker).
    const stillCollapsed = stepSidebarDrag(false, SIDEBAR_MIN_WIDTH - 1);
    expect(stillCollapsed.open).toBe(false);
    expect(commitSidebarDrag(stillCollapsed, 340).open).toBe(false);

    // Reaching the default minimum width reopens inside the same drag.
    const reopened = stepSidebarDrag(false, SIDEBAR_MIN_WIDTH);
    expect(reopened).toEqual({ open: true, cssWidth: SIDEBAR_MIN_WIDTH });
    expect(commitSidebarDrag(reopened, 340)).toEqual({
      open: true,
      width: SIDEBAR_MIN_WIDTH,
    });
  });

  it("snaps release inside the min-width band back to min without toggling", () => {
    // An un-dragged click previews at the starting open width, so committing
    // never toggles open/closed.
    const idleClick = { open: true, cssWidth: 300 };
    expect(commitSidebarDrag(idleClick, 300)).toEqual({
      open: true,
      width: 300,
    });
    // A sub-minimum preview still commits to minimum width (never leaves a
    // resting width narrower than default).
    expect(commitSidebarDrag({ open: true, cssWidth: 140 }, 300)).toEqual({
      open: true,
      width: SIDEBAR_MIN_WIDTH,
    });
  });
});
