import { describe, expect, it } from "vitest";
import { matchOffsets } from "./find-highlight";

describe("matchOffsets", () => {
  it("finds case-insensitive, non-overlapping occurrences", () => {
    expect(matchOffsets("the cat sat on the mat", "the")).toEqual([0, 15]);
    expect(matchOffsets("Alpha alpha ALPHA", "alpha")).toEqual([0, 6, 12]);
    expect(matchOffsets("aaa", "aa")).toEqual([0]);
  });

  it("returns nothing for an empty needle or no match", () => {
    expect(matchOffsets("anything", "")).toEqual([]);
    expect(matchOffsets("anything", "zzz")).toEqual([]);
    expect(matchOffsets("", "x")).toEqual([]);
  });
});
