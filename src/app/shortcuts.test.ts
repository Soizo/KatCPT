/** Shortcut regressions: canonical storage, multiple bindings per action,
 * conflict reporting, mac display pieces and the modifier rule that keeps a
 * binding from swallowing ordinary typing. */

import { describe, expect, it } from "vitest";
import {
  actionForCombo,
  comboFromEvent,
  conflictedActions,
  DEFAULT_SHORTCUTS,
  formatShortcutParts,
  moveShortcut,
  normalizeShortcut,
  normalizeShortcuts,
  parseShortcut,
  shortcutConflicts,
} from "./shortcuts";

const press = (
  key: string,
  modifiers: Partial<
    Record<
      "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "isComposing",
      boolean
    >
  > = {},
) => ({
  key,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...modifiers,
});

describe("shortcut bindings", () => {
  it("seeds the four actions without conflicts", () => {
    expect(DEFAULT_SHORTCUTS.newSession).toEqual(["meta+shift+o"]);
    expect(DEFAULT_SHORTCUTS.newWindow).toEqual(["meta+n"]);
    expect(DEFAULT_SHORTCUTS.duplicateWindow).toEqual(["meta+shift+n"]);
    expect(DEFAULT_SHORTCUTS.openPreferences).toEqual(["meta+,"]);
    expect(
      shortcutConflicts(DEFAULT_SHORTCUTS).map((conflict) => conflict.combo),
    ).toEqual([]);
  });

  it("reads a key event only with a primary modifier", () => {
    expect(comboFromEvent(press(",", { metaKey: true }))).toBe("meta+,");
    expect(comboFromEvent(press(",", { ctrlKey: true }))).toBe("ctrl+,");
    expect(comboFromEvent(press(",", { altKey: true }))).toBe("alt+,");
    // Typing alone, capitals included, never matches a shortcut.
    expect(comboFromEvent(press(","))).toBeNull();
    expect(comboFromEvent(press("J", { shiftKey: true }))).toBeNull();
    expect(comboFromEvent(press("Shift", { shiftKey: true }))).toBeNull();
    expect(
      comboFromEvent(press("j", { metaKey: true, isComposing: true })),
    ).toBeNull();
  });

  it("keeps Shift as part of a combo and folds letter case", () => {
    expect(comboFromEvent(press("J", { metaKey: true, shiftKey: true }))).toBe(
      "meta+shift+j",
    );
  });

  it("renormalizes a hand-written order and keeps a plus key", () => {
    expect(normalizeShortcut("shift+meta+k")).toBe("meta+shift+k");
    expect(normalizeShortcut("meta++")).toBe("meta++");
    expect(parseShortcut("meta++")?.key).toBe("+");
    expect(normalizeShortcut("k")).toBeNull();
    expect(normalizeShortcut("meta")).toBeNull();
  });

  it("migrates a scalar, dedupes a list, and keeps an explicit empty list", () => {
    expect(
      normalizeShortcuts({
        openPreferences: "shift+meta+k",
        newWindow: ["alt+n", "alt+n", "banana"],
        newSession: [],
        openSearch: "meta+f",
      }),
    ).toEqual({
      ...DEFAULT_SHORTCUTS,
      openPreferences: ["meta+shift+k"],
      newWindow: ["alt+n"],
      newSession: [],
    });
  });

  it("fills defaults for missing or unusable entries", () => {
    expect(normalizeShortcuts({ openPreferences: "banana" })).toEqual(
      DEFAULT_SHORTCUTS,
    );
    expect(normalizeShortcuts({ newWindow: ["banana"] })).toEqual(
      DEFAULT_SHORTCUTS,
    );
    expect(normalizeShortcuts(null)).toEqual(DEFAULT_SHORTCUTS);
  });

  it("moves a binding between actions and unbinds it without a target", () => {
    const moved = moveShortcut(
      DEFAULT_SHORTCUTS,
      "newSession",
      "meta+shift+o",
      "newWindow",
    );
    expect(moved.newSession).toEqual([]);
    expect(moved.newWindow).toEqual(["meta+n", "meta+shift+o"]);
    expect(
      moveShortcut(moved, "newWindow", "meta+shift+o", null).newWindow,
    ).toEqual(["meta+n"]);
  });

  it("ignores a self drop or a missing combo and dedupes the target", () => {
    expect(
      moveShortcut(DEFAULT_SHORTCUTS, "newWindow", "meta+n", "newWindow"),
    ).toBe(DEFAULT_SHORTCUTS);
    expect(
      moveShortcut(DEFAULT_SHORTCUTS, "newWindow", "meta+k", "newSession"),
    ).toBe(DEFAULT_SHORTCUTS);
    const shared = moveShortcut(
      { ...DEFAULT_SHORTCUTS, newSession: ["meta+n", "meta+shift+o"] },
      "newSession",
      "meta+n",
      "newWindow",
    );
    expect(shared.newWindow).toEqual(["meta+n"]);
  });

  it("names both owners of a duplicate and dispatches the first", () => {
    const shortcuts = normalizeShortcuts({
      newSession: ["meta+n"],
      newWindow: ["meta+n"],
      duplicateWindow: ["meta+shift+n"],
    });
    expect(shortcutConflicts(shortcuts)).toEqual([
      { combo: "meta+n", actions: ["newSession", "newWindow"] },
    ]);
    expect(conflictedActions(shortcuts, "newSession")).toEqual(["newWindow"]);
    expect(conflictedActions(shortcuts, "newWindow")).toEqual(["newSession"]);
    expect(actionForCombo(shortcuts, "meta+n")).toBe("newSession");
    expect(actionForCombo(shortcuts, "meta+shift+n")).toBe("duplicateWindow");
    expect(actionForCombo(shortcuts, "meta+shift+o")).toBeUndefined();
  });

  it("renders one piece per keycap, in Apple's modifier order", () => {
    expect(formatShortcutParts("ctrl+alt+shift+meta+k", true)).toEqual([
      "⌃",
      "⌥",
      "⇧",
      "⌘",
      "k",
    ]);
    expect(formatShortcutParts("meta+,", true)).toEqual(["⌘", ","]);
    expect(formatShortcutParts("meta+,", false)).toEqual(["Meta", ","]);
    expect(formatShortcutParts("meta+space", true)).toEqual(["⌘", "Space"]);
    expect(formatShortcutParts(null, true)).toEqual([]);
  });
});
