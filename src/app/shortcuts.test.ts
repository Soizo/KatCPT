/** Shortcut regressions: canonical storage, mac display pieces and the
 * modifier rule that keeps a binding from swallowing ordinary typing. */

import { describe, expect, it } from "vitest";
import {
  comboFromEvent,
  DEFAULT_SHORTCUTS,
  formatShortcutParts,
  normalizeShortcut,
  normalizeShortcuts,
  parseShortcut,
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
  it("seeds Command-comma and stores it canonically", () => {
    expect(DEFAULT_SHORTCUTS.openPreferences).toBe("meta+,");
    expect(normalizeShortcut("meta+,")).toBe("meta+,");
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

  it("fills defaults, repairs bad entries and drops unknown actions", () => {
    expect(
      normalizeShortcuts({
        openPreferences: "ctrl+shift+p",
        openSearch: "meta+f",
      }),
    ).toEqual({ openPreferences: "ctrl+shift+p" });
    expect(normalizeShortcuts({ openPreferences: "banana" })).toEqual(
      DEFAULT_SHORTCUTS,
    );
    expect(normalizeShortcuts(null)).toEqual(DEFAULT_SHORTCUTS);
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
