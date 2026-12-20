/** Undo/redo for the settings text fields. Controlled inputs write every
 * keystroke to the store, which breaks the browser's native undo stack, so
 * each field keeps its own history here instead. Stacks live in module memory
 * keyed by field: blur, focus and section switches keep them, and closing the
 * settings window destroys the webview, which clears everything.
 *
 * Steps: typing groups into bursts (a quiet gap longer than BURST_MS starts a
 * new step), blur ends a burst, and a value change from outside the field —
 * Reset, an external editor apply, another window's sync — is one step. An IME
 * composition is one step, recorded when it ends. A fresh edit clears redo. */

import {
  useLayoutEffect,
  useMemo,
  type ChangeEvent,
  type CompositionEvent,
  type KeyboardEvent,
} from "react";

const BURST_MS = 500;
const MAX_STEPS = 200;

export type FieldSnapshot = { value: string; start: number; end: number };

/** One field's stacks. `now` rides in on edits so tests drive time directly. */
export class FieldHistory {
  private undoStack: FieldSnapshot[] = [];
  private redoStack: FieldSnapshot[] = [];
  private last: FieldSnapshot;
  private lastEditAt = 0;
  private boundary = true;
  private composing = false;
  private preCompose: FieldSnapshot | null = null;

  constructor(initial: string) {
    this.last = { value: initial, start: initial.length, end: initial.length };
  }

  get value(): string {
    return this.last.value;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  private push(snapshot: FieldSnapshot): void {
    this.undoStack.push(snapshot);
    if (this.undoStack.length > MAX_STEPS) this.undoStack.shift();
    this.redoStack = [];
  }

  /** A typing commit from the field itself. */
  edit(next: string, start: number, end: number, now: number): void {
    const snapshot = { value: next, start, end };
    if (next === this.last.value) {
      this.last = snapshot;
      return;
    }
    // Mid-composition the text rides along unstepped; composeEnd banks it.
    if (this.composing) {
      this.last = snapshot;
      return;
    }
    if (this.boundary || now - this.lastEditAt > BURST_MS) this.push(this.last);
    this.boundary = false;
    this.lastEditAt = now;
    this.last = snapshot;
  }

  /** A value change from outside the field: one undoable step. */
  external(next: string): void {
    if (next === this.last.value) return;
    this.push(this.last);
    this.last = { value: next, start: next.length, end: next.length };
    this.boundary = true;
  }

  /** Leaving the field ends the burst; the next keystroke starts a new step. */
  blur(): void {
    this.boundary = true;
  }

  composeStart(): void {
    this.composing = true;
    this.preCompose = this.last;
  }

  composeEnd(next: string, start: number, end: number, now: number): void {
    this.composing = false;
    const before = this.preCompose ?? this.last;
    this.preCompose = null;
    if (next !== before.value) this.push(before);
    this.last = { value: next, start, end };
    this.lastEditAt = now;
    this.boundary = false;
  }

  undo(): FieldSnapshot | null {
    const snapshot = this.undoStack.pop();
    if (!snapshot) return null;
    this.redoStack.push(this.last);
    this.last = snapshot;
    this.boundary = true;
    return snapshot;
  }

  redo(): FieldSnapshot | null {
    const snapshot = this.redoStack.pop();
    if (!snapshot) return null;
    this.undoStack.push(this.last);
    this.last = snapshot;
    this.boundary = true;
    return snapshot;
  }
}

const histories = new Map<string, FieldHistory>();

/** The shared history for a field key, created on first touch. Keys carry the
 * edited object's id (e.g. `agent:<id>:systemPrompt`) so switching agents or
 * sections never mixes two fields' steps. */
export const fieldHistoryFor = (key: string, initial: string): FieldHistory => {
  let history = histories.get(key);
  if (!history) {
    history = new FieldHistory(initial);
    histories.set(key, history);
  }
  return history;
};

type FieldElement = HTMLInputElement | HTMLTextAreaElement;

export type FieldHistoryProps = {
  onChange: (event: ChangeEvent<FieldElement>) => void;
  onKeyDown: (event: KeyboardEvent<FieldElement>) => void;
  onBlur: () => void;
  onCompositionStart: () => void;
  onCompositionEnd: (event: CompositionEvent<FieldElement>) => void;
};

const caret = (el: FieldElement): [number, number] => [
  el.selectionStart ?? el.value.length,
  el.selectionEnd ?? el.value.length,
];

/** Spread the returned handlers onto a controlled input/textarea; `commit`
 * writes the value to the store exactly like the field's own onChange did.
 * A null key passes through untouched (CodeInput without a historyKey). */
export function useFieldHistory(
  key: string | null,
  value: string,
  commit: (value: string) => void,
): FieldHistoryProps {
  // Bank outside changes (Reset, external editor, cross-window sync) before
  // paint so the next keystroke builds on the new base. Own commits already
  // match `last`, so this is a no-op for them.
  useLayoutEffect(() => {
    if (key !== null) fieldHistoryFor(key, value).external(value);
  }, [key, value]);

  return useMemo(() => {
    if (key === null) {
      return {
        onChange: (event) => commit(event.currentTarget.value),
        onKeyDown: () => {},
        onBlur: () => {},
        onCompositionStart: () => {},
        onCompositionEnd: () => {},
      };
    }
    const history = () => fieldHistoryFor(key, value);
    return {
      onChange: (event) => {
        const el = event.currentTarget;
        const [start, end] = caret(el);
        history().edit(el.value, start, end, performance.now());
        commit(el.value);
      },
      onKeyDown: (event) => {
        if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
        if (event.nativeEvent.isComposing) return;
        const pressed = event.key.toLowerCase();
        const isUndo = pressed === "z" && !event.shiftKey;
        const isRedo = (pressed === "z" && event.shiftKey) || pressed === "y";
        if (!isUndo && !isRedo) return;
        const snapshot = isUndo ? history().undo() : history().redo();
        if (!snapshot) return;
        event.preventDefault();
        const el = event.currentTarget;
        commit(snapshot.value);
        // The controlled value lands on the next render; put the caret back
        // once it has, on the same element that issued the key.
        requestAnimationFrame(() =>
          el.setSelectionRange(snapshot.start, snapshot.end),
        );
      },
      onBlur: () => history().blur(),
      onCompositionStart: () => history().composeStart(),
      onCompositionEnd: (event) => {
        const el = event.currentTarget;
        const [start, end] = caret(el);
        history().composeEnd(el.value, start, end, performance.now());
        commit(el.value);
      },
    };
  }, [key, value, commit]);
}
