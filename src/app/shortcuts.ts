/** App-wide keyboard shortcuts. A binding is stored in the profile's YAML as
 * a canonical `meta+shift+k` string, so it stays hand-editable. A binding
 * needs a primary modifier (meta, ctrl or alt): without one, ordinary typing
 * would fire it. */

export type ShortcutAction = "openPreferences";

/** Every bindable action, in display order. */
export const SHORTCUT_ACTIONS: ShortcutAction[] = ["openPreferences"];

export type Shortcuts = Record<ShortcutAction, string>;

export const DEFAULT_SHORTCUTS: Shortcuts = {
  openPreferences: "meta+,",
};

export type ShortcutCombo = {
  meta: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
};

export type KeyEventLike = {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
};

const MODIFIERS = ["meta", "ctrl", "alt", "shift"] as const;
type Modifier = (typeof MODIFIERS)[number];

const MODIFIER_KEYS = new Set([
  "Meta",
  "Control",
  "Alt",
  "Shift",
  "CapsLock",
  "Fn",
]);

const KEY_LABELS: Record<string, string> = {
  space: "Space",
  Escape: "Esc",
  Enter: "Return",
  Backspace: "Delete",
  Tab: "Tab",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
};

const isMac = () =>
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.userAgent);

/** One key as `event.key` reports it, folded to the form we store: letters
 * lose the case Shift gave them, and the space bar gets a readable name. */
const normalizeKey = (key: string): string => {
  if (key === " " || key === "Spacebar") return "space";
  if (key.length === 1) return key.toLowerCase();
  return key;
};

export const serializeShortcut = (combo: ShortcutCombo): string =>
  [...MODIFIERS.filter((m) => combo[m]), combo.key].join("+");

export const parseShortcut = (value: string): ShortcutCombo | null => {
  const parts = value.split("+");
  const combo: ShortcutCombo = {
    meta: false,
    ctrl: false,
    alt: false,
    shift: false,
    key: "",
  };
  let index = 0;
  while (index < parts.length && MODIFIERS.includes(parts[index] as Modifier)) {
    combo[parts[index] as Modifier] = true;
    index += 1;
  }
  // The key itself may be "+", so the rest of the split belongs to it.
  combo.key = parts.slice(index).join("+");
  if (combo.key.length === 1) combo.key = combo.key.toLowerCase();
  if (combo.key.toLowerCase() === "space") combo.key = "space";
  if (!combo.key || MODIFIER_KEYS.has(combo.key)) return null;
  // Shift alone cannot separate a shortcut from ordinary capitalised typing.
  if (!combo.meta && !combo.ctrl && !combo.alt) return null;
  return combo;
};

/** A hand-edited binding is repaired on read; unknown values fall back. */
export const normalizeShortcut = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const combo = parseShortcut(value);
  return combo ? serializeShortcut(combo) : null;
};

/** Fill missing or broken bindings from the seeds; unknown actions drop. */
export const normalizeShortcuts = (value: unknown): Shortcuts => {
  const stored =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const next = { ...DEFAULT_SHORTCUTS };
  for (const action of SHORTCUT_ACTIONS) {
    const combo = normalizeShortcut(stored[action]);
    if (combo) next[action] = combo;
  }
  return next;
};

/** The canonical binding for a key event, or null while the event is a bare
 * modifier, an IME composition, or a key with no primary modifier. */
export const comboFromEvent = (event: KeyEventLike): string | null => {
  if (event.isComposing) return null;
  if (MODIFIER_KEYS.has(event.key)) return null;
  if (!event.metaKey && !event.ctrlKey && !event.altKey) return null;
  const key = normalizeKey(event.key);
  if (!key) return null;
  return serializeShortcut({
    meta: event.metaKey,
    ctrl: event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey,
    key,
  });
};

/** Keycap-sized pieces, in Apple's modifier order; the recorder renders one
 * Kbd per piece so a combo reads as separate keys. */
export const formatShortcutParts = (
  value: string | null,
  mac = isMac(),
): string[] => {
  if (!value) return [];
  const combo = parseShortcut(value);
  if (!combo) return [value];
  const modifiers = mac
    ? { ctrl: "⌃", alt: "⌥", shift: "⇧", meta: "⌘" }
    : { ctrl: "Ctrl", alt: "Alt", shift: "Shift", meta: "Meta" };
  const parts: string[] = [];
  if (combo.ctrl) parts.push(modifiers.ctrl);
  if (combo.alt) parts.push(modifiers.alt);
  if (combo.shift) parts.push(modifiers.shift);
  if (combo.meta) parts.push(modifiers.meta);
  parts.push(KEY_LABELS[combo.key] ?? combo.key);
  return parts;
};
