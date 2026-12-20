/** The settings field history: burst grouping, outside-change steps, IME and
 * the redo contract — the branches a controlled input cannot rely on the
 * browser's native undo stack for. */

import { describe, expect, it } from "vitest";
import { FieldHistory } from "./field-history";

const type = (h: FieldHistory, value: string, now: number) =>
  h.edit(value, value.length, value.length, now);

describe("field history", () => {
  it("groups a typing burst into one step and splits on a quiet gap", () => {
    const h = new FieldHistory("");
    type(h, "a", 0);
    type(h, "ab", 100);
    type(h, "abc", 200);
    type(h, "abcd", 1000); // > BURST_MS after the last edit
    expect(h.undo()?.value).toBe("abc");
    expect(h.undo()?.value).toBe("");
    expect(h.canUndo).toBe(false);
  });

  it("starts a new step after blur even inside the burst gap", () => {
    const h = new FieldHistory("");
    type(h, "a", 0);
    h.blur();
    type(h, "ab", 100);
    expect(h.undo()?.value).toBe("a");
    expect(h.undo()?.value).toBe("");
  });

  it("banks an outside change (Reset) as one step", () => {
    const h = new FieldHistory("persona");
    type(h, "persona edit", 0);
    h.external("persona"); // Reset lands from the store
    expect(h.value).toBe("persona");
    expect(h.undo()?.value).toBe("persona edit");
    expect(h.undo()?.value).toBe("persona");
    // The banked reset itself is a step: redo walks back to it.
    expect(h.redo()?.value).toBe("persona edit");
    expect(h.redo()?.value).toBe("persona");
  });

  it("clears redo on a fresh edit and keeps caret with each snapshot", () => {
    const h = new FieldHistory("");
    h.edit("ab", 1, 2, 0);
    expect(h.undo()).toEqual({ value: "", start: 0, end: 0 });
    expect(h.redo()).toEqual({ value: "ab", start: 1, end: 2 });
    expect(h.undo()?.value).toBe("");
    type(h, "x", 100);
    expect(h.canRedo).toBe(false);
    expect(h.undo()?.value).toBe("");
  });

  it("records one step for a whole IME composition", () => {
    const h = new FieldHistory("ni");
    h.composeStart();
    type(h, "你", 0); // composing text rides along unstepped
    type(h, "你好", 100);
    h.composeEnd("你好", 2, 2, 150);
    expect(h.undo()?.value).toBe("ni");
    expect(h.canUndo).toBe(false);
    // Typing right after the composition joins its step.
    type(h, "你好呀", 200);
    expect(h.undo()?.value).toBe("ni");
  });

  it("caps the undo stack, dropping the oldest steps", () => {
    const h = new FieldHistory("");
    for (let i = 1; i <= 250; i++) type(h, `s${i}`, i * 1000);
    for (let i = 0; i < 200; i++) expect(h.undo()).not.toBeNull();
    expect(h.canUndo).toBe(false);
    expect(h.value).toBe("s50");
  });
});
