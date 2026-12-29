/** Shortcut binding canonicalization, text-input safety and conflict policy. */

import { describe, expect, it } from "vitest";
import {
  actionForCombo,
  canDispatchShortcut,
  comboFromEvent,
  DEFAULT_SHORTCUTS,
  formatShortcutParts,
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
  it("seeds actions without conflicts", () => {
    expect(DEFAULT_SHORTCUTS.newSession).toEqual(["meta+shift+o"]);
    expect(DEFAULT_SHORTCUTS.newWindow).toEqual(["meta+n"]);
    expect(shortcutConflicts(DEFAULT_SHORTCUTS)).toEqual([]);
  });

  it("rejects bare Option, editing chords and modifier-less typing", () => {
    expect(comboFromEvent(press(",", { metaKey: true }))).toBe("meta+,");
    expect(comboFromEvent(press(",", { ctrlKey: true }))).toBe("ctrl+,");
    expect(comboFromEvent(press("e", { altKey: true }))).toBeNull();
    expect(comboFromEvent(press("c", { metaKey: true }))).toBeNull();
    expect(comboFromEvent(press("v", { ctrlKey: true }))).toBeNull();
    expect(
      comboFromEvent(press("z", { metaKey: true, shiftKey: true })),
    ).toBeNull();
    expect(comboFromEvent(press(","))).toBeNull();
    expect(comboFromEvent(press("J", { shiftKey: true }))).toBeNull();
    expect(
      comboFromEvent(press("j", { metaKey: true, isComposing: true })),
    ).toBeNull();
  });

  it("allows Option only alongside ⌘ or Ctrl when not reserved", () => {
    expect(comboFromEvent(press("n", { metaKey: true, altKey: true }))).toBe(
      "meta+alt+n",
    );
    expect(normalizeShortcut("ctrl+alt+n")).toBe("ctrl+alt+n");
    expect(normalizeShortcut("alt+n")).toBeNull();
  });

  it("normalizes canonical order and keeps plus keys", () => {
    expect(normalizeShortcut("shift+meta+k")).toBe("meta+shift+k");
    expect(normalizeShortcut("meta++")).toBe("meta++");
    expect(parseShortcut("meta++")?.key).toBe("+");
  });

  it("migrates scalars, drops unsafe hand-edited entries, and preserves explicit unbinding", () => {
    expect(
      normalizeShortcuts({
        openPreferences: "shift+meta+k",
        newWindow: ["alt+n", "ctrl+k"],
        newSession: [],
      }),
    ).toEqual({
      ...DEFAULT_SHORTCUTS,
      openPreferences: ["meta+shift+k"],
      newWindow: ["ctrl+k"],
      newSession: [],
    });
  });

  it("fills defaults for unusable stored entries", () => {
    expect(normalizeShortcuts({ openPreferences: "alt+p" })).toEqual(
      DEFAULT_SHORTCUTS,
    );
  });

  it("dispatches nothing for ambiguous hand-edited duplicates", () => {
    const shortcuts = normalizeShortcuts({
      newSession: ["meta+n"],
      newWindow: ["meta+n"],
    });
    expect(shortcutConflicts(shortcuts)).toHaveLength(1);
    expect(actionForCombo(shortcuts, "meta+n")).toBeUndefined();
    expect(actionForCombo(shortcuts, "meta+shift+n")).toBe("duplicateWindow");
  });

  it("only lets ⌘ commands dispatch inside editable fields", () => {
    const meta = press("n", { metaKey: true });
    const ctrl = press("k", { ctrlKey: true });
    expect(canDispatchShortcut(meta, false)).toBe(true);
    expect(canDispatchShortcut(meta, true)).toBe(true);
    expect(canDispatchShortcut(ctrl, false)).toBe(true);
    expect(canDispatchShortcut(ctrl, true)).toBe(false);
  });

  it("formats Apple keycaps", () => {
    expect(formatShortcutParts("meta+,", true)).toEqual(["⌘", ","]);
    expect(formatShortcutParts("meta+space", true)).toEqual(["⌘", "Space"]);
    expect(formatShortcutParts(null, true)).toEqual([]);
  });
});
