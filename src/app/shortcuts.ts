/** App-wide keyboard shortcuts. Each action keeps a list of canonical
 * `meta+shift+k` strings in YAML. Bindings require ⌘ or Ctrl; bare Option/Alt
 * is reserved for typing special characters, and editing chords stay native. */

export type ShortcutAction =
  | "newSession"
  | "newWindow"
  | "duplicateWindow"
  | "findInSession"
  | "openPreferences";

/** Every bindable action, in display and dispatch order. */
export const SHORTCUT_ACTIONS: ShortcutAction[] = [
  "newSession",
  "newWindow",
  "duplicateWindow",
  "findInSession",
  "openPreferences",
];

export type Shortcuts = Record<ShortcutAction, string[]>;

export const DEFAULT_SHORTCUTS: Shortcuts = {
  newSession: ["meta+shift+o"],
  newWindow: ["meta+n"],
  duplicateWindow: ["meta+shift+n"],
  findInSession: ["meta+f"],
  openPreferences: ["meta+,"],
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

const EDITING_RESERVED = new Set([
  "meta+c",
  "meta+x",
  "meta+v",
  "meta+shift+v",
  "meta+a",
  "meta+z",
  "meta+shift+z",
  "ctrl+c",
  "ctrl+x",
  "ctrl+v",
  "ctrl+a",
  "ctrl+z",
  "ctrl+shift+z",
  "ctrl+y",
]);

const bareAlt = (combo: ShortcutCombo) =>
  combo.alt && !combo.meta && !combo.ctrl;

export type ShortcutRejection = "bare-alt" | "editing-reserved" | null;

export const rejectCombo = (combo: ShortcutCombo): ShortcutRejection => {
  if (bareAlt(combo)) return "bare-alt";
  if (EDITING_RESERVED.has(serializeShortcut(combo))) return "editing-reserved";
  return null;
};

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
  if (!combo.meta && !combo.ctrl) return null;
  if (rejectCombo(combo)) return null;
  return combo;
};

/** A hand-edited binding is repaired on read; unknown values fall back. */
export const normalizeShortcut = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const combo = parseShortcut(value);
  return combo ? serializeShortcut(combo) : null;
};

const cloneDefaults = (): Shortcuts =>
  Object.fromEntries(
    SHORTCUT_ACTIONS.map((action) => [action, [...DEFAULT_SHORTCUTS[action]]]),
  ) as Shortcuts;

/** Fill missing or broken bindings from the seeds; unknown actions drop. A
 * scalar is the old one-binding shape, an array is the current one, and an
 * explicit empty array means the action is intentionally unbound. */
export const normalizeShortcuts = (value: unknown): Shortcuts => {
  const stored =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const next = cloneDefaults();
  for (const action of SHORTCUT_ACTIONS) {
    if (!(action in stored)) continue;
    const raw = stored[action];
    const entries = Array.isArray(raw)
      ? raw
      : typeof raw === "string"
        ? [raw]
        : null;
    if (!entries) continue;
    const seen = new Set<string>();
    const bindings: string[] = [];
    for (const entry of entries) {
      const combo = normalizeShortcut(entry);
      if (combo && !seen.has(combo)) {
        seen.add(combo);
        bindings.push(combo);
      }
    }
    // All entries were unusable: fall back rather than disable the action.
    if (!bindings.length && entries.length) continue;
    next[action] = bindings;
  }
  return next;
};

export type ShortcutConflict = {
  combo: string;
  actions: ShortcutAction[];
};

/** Every combo bound to more than one action. Stored duplicates stay put so
 * the preferences row can name both owners; dispatch takes the first action
 * in SHORTCUT_ACTIONS order. */
export const shortcutConflicts = (shortcuts: Shortcuts): ShortcutConflict[] => {
  const byCombo = new Map<string, ShortcutAction[]>();
  for (const action of SHORTCUT_ACTIONS)
    for (const combo of shortcuts[action]) {
      const owners = byCombo.get(combo);
      if (!owners) byCombo.set(combo, [action]);
      else if (!owners.includes(action)) owners.push(action);
    }
  return [...byCombo]
    .filter(([, actions]) => actions.length > 1)
    .map(([combo, actions]) => ({ combo, actions }));
};

/** The other actions already using any of this action's keys. */
export const conflictedActions = (
  shortcuts: Shortcuts,
  action: ShortcutAction,
): ShortcutAction[] => {
  const own = new Set(shortcuts[action]);
  const others = new Set<ShortcutAction>();
  for (const other of SHORTCUT_ACTIONS) {
    if (other === action) continue;
    if (shortcuts[other].some((combo) => own.has(combo))) others.add(other);
  }
  return [...others];
};

/** The action a key press runs; ambiguous hand-edited duplicates run nothing. */
export const actionForCombo = (
  shortcuts: Shortcuts,
  combo: string | null,
): ShortcutAction | undefined => {
  if (!combo) return undefined;
  const owners = SHORTCUT_ACTIONS.filter((action) =>
    shortcuts[action].includes(combo),
  );
  return owners.length === 1 ? owners[0] : undefined;
};

/** The canonical binding for a key event, or null while the event is a bare
 * modifier, an IME composition, or a key with no primary modifier. */
export const comboFromEvent = (event: KeyEventLike): string | null => {
  if (event.isComposing) return null;
  if (MODIFIER_KEYS.has(event.key)) return null;
  if (!event.metaKey && !event.ctrlKey) return null;
  const key = normalizeKey(event.key);
  if (!key) return null;
  const combo: ShortcutCombo = {
    meta: event.metaKey,
    ctrl: event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey,
    key,
  };
  return rejectCombo(combo) ? null : serializeShortcut(combo);
};

export const shortcutRejectedReason = (
  event: KeyEventLike,
): Exclude<ShortcutRejection, null> | null => {
  if (event.isComposing || MODIFIER_KEYS.has(event.key)) return null;
  if (event.altKey && !event.metaKey && !event.ctrlKey) return "bare-alt";
  const rawKey = normalizeKey(event.key);
  const combo: ShortcutCombo = {
    meta: event.metaKey,
    ctrl: event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey,
    key: rawKey,
  };
  return rejectCombo(combo) === "editing-reserved" ? "editing-reserved" : null;
};

/** In editable fields only ⌘ app commands dispatch; Ctrl/Option chords keep
 * native text-editing behavior. */
export const canDispatchShortcut = (
  event: KeyEventLike,
  editableTarget: boolean,
): boolean =>
  comboFromEvent(event) !== null && (!editableTarget || event.metaKey);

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
