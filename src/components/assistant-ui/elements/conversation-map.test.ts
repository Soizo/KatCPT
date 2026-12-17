import { describe, expect, it } from "vitest";

import {
  easeOffset,
  followWindow,
  stepWindow,
  taperScale,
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

describe("taperScale", () => {
  it("draws full ticks through the middle of the band", () => {
    // Centres at least an edge-zone away from both ends.
    expect(taperScale(10.5, 0, 20, 2)).toBe(1);
    expect(taperScale(17.5, 0, 20, 2)).toBe(1);
    expect(taperScale(21.5, 10, 20, 2)).toBe(1);
  });

  it("drops ticks past the band and floors those just inside an edge", () => {
    expect(taperScale(10, 10, 20, 2)).toBe(0); // exactly on the edge
    expect(taperScale(9.5, 10, 20, 2)).toBe(0); // above the band
    expect(taperScale(30, 10, 20, 2)).toBe(0);
    expect(taperScale(31, 10, 20, 2)).toBe(0); // below the band
    // Deep in the zone the curve is under the floor, which pins it.
    expect(taperScale(10.1, 10, 20, 2)).toBe(0.25);
    expect(taperScale(29.9, 10, 20, 2)).toBe(0.25);
  });

  it("eases through the edge zone, symmetric about the band", () => {
    const top = taperScale(11, 10, 20, 2); // distance 1 into the top edge
    const bottom = taperScale(29, 10, 20, 2); // distance 1 into the bottom
    expect(top).toBeCloseTo(0.5 ** 0.8, 6);
    expect(top).toBe(bottom);
    expect(top).toBeGreaterThan(0.25);
    expect(top).toBeLessThan(1);
  });

  it("carries fractional offsets while the crown slides", () => {
    // The slide past an entry shrinks its distance in, tapering it live.
    expect(taperScale(11.9, 10.4, 20, 2)).toBeCloseTo(0.75 ** 0.8, 6);
    expect(taperScale(10.5, 10.4, 20, 2)).toBe(0.25); // 0.1 in: floored
    expect(taperScale(9.5, 10.4, 20, 2)).toBe(0); // left behind by the slide
    // Even the minimum one-tick band still draws its centre.
    expect(taperScale(10.5, 10, 1, 2)).toBeCloseTo(0.25 ** 0.8, 6);
  });
});

describe("easeOffset", () => {
  it("travels a fixed share of the remaining distance per frame", () => {
    expect(easeOffset(0, 10)).toBe(2.5);
    expect(easeOffset(2.5, 10)).toBe(4.375);
    expect(easeOffset(5, 0)).toBe(3.75); // reversing shares the same curve
  });

  it("snaps home and stops, in both directions", () => {
    expect(easeOffset(9.995, 10)).toBe(10);
    expect(easeOffset(0.004, 0)).toBe(0);
    expect(easeOffset(10, 10)).toBe(10);
    // Chasing long enough lands exactly on the target, without overshoot.
    let value = 0;
    for (let frame = 0; frame < 200; frame += 1) value = easeOffset(value, 10);
    expect(value).toBe(10);
  });
});
