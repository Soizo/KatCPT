import { describe, expect, it } from "vitest";
import { AUTO_COMPACT_CAP, compactBudget } from "./token-budget";

describe("auto compact budget", () => {
  it("caps a huge model window and leaves room below a small one", () => {
    expect(compactBudget(1_048_576)).toBe(AUTO_COMPACT_CAP);
    expect(compactBudget(undefined)).toBe(AUTO_COMPACT_CAP);
    expect(compactBudget(64_000)).toBe(48_000);
    expect(compactBudget(32_000)).toBe(32_000);
  });
});
