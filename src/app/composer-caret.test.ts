import { describe, expect, it } from "vitest";
import { resolveCaretOffset } from "./composer-caret";

describe("resolveCaretOffset", () => {
  it("puts a never-edited session at the end of its draft", () => {
    expect(resolveCaretOffset(undefined, 7)).toBe(7);
    expect(resolveCaretOffset(undefined, 0)).toBe(0);
  });

  it("clamps a remembered offset to the current draft", () => {
    expect(resolveCaretOffset(3, 7)).toBe(3);
    expect(resolveCaretOffset(-2, 7)).toBe(0);
    expect(resolveCaretOffset(12, 7)).toBe(7);
    expect(resolveCaretOffset(4, 0)).toBe(0);
  });
});
