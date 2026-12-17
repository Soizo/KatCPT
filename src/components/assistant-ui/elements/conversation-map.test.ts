import { describe, expect, it } from "vitest";

import {
  followWindow,
  stepWindow,
  windowCapacity,
} from "./conversation-map";

describe("windowCapacity", () => {
  it("counts whole ticks at the resting pitch", () => {
    expect(windowCapacity(280)).toBe(20);
    // A remainder shorter than a tick does not buy another row.
    expect(windowCapacity(281)).toBe(20);
    // The rail always shows at least one tick, however short the viewport.
    expect(windowCapacity(0)).toBe(1);
    expect(windowCapacity(-40)).toBe(1);
  });
});

describe("stepWindow", () => {
  it("slides the window and clamps both ends", () => {
    expect(stepWindow(0, 3, 10, 50)).toBe(3);
    expect(stepWindow(3, -1, 10, 50)).toBe(2);
    // The last window starts at total - capacity, never past it.
    expect(stepWindow(0, 100, 10, 50)).toBe(40);
    expect(stepWindow(40, 5, 10, 50)).toBe(40);
    expect(stepWindow(0, -5, 10, 50)).toBe(0);
  });

  it("stays at zero while the entries fit", () => {
    expect(stepWindow(0, 4, 10, 6)).toBe(0);
  });
});

describe("followWindow", () => {
  it("does not move while the index is already in the window", () => {
    expect(followWindow(10, 10, 10, 50)).toBe(10);
    expect(followWindow(10, 19, 10, 50)).toBe(10);
  });

  it("slides the leaving index to the near edge instead of recentering", () => {
    // One past the bottom edge moves the window by exactly one tick.
    expect(followWindow(10, 20, 10, 50)).toBe(11);
    expect(followWindow(10, 30, 10, 50)).toBe(21);
    // Above the top edge likewise.
    expect(followWindow(10, 9, 10, 50)).toBe(9);
    expect(followWindow(10, 0, 10, 50)).toBe(0);
  });

  it("clamps against the list ends and a shrinking entry list", () => {
    expect(followWindow(40, 49, 10, 50)).toBe(40);
    // Entries removed below the window: the offset is pulled back inside.
    expect(followWindow(40, -1, 10, 42)).toBe(32);
    // The list fits again: the window resets to the head.
    expect(followWindow(40, 5, 10, 8)).toBe(0);
    // No active turn (index -1) only clamps, it never follows.
    expect(followWindow(5, -1, 10, 50)).toBe(5);
  });
});
