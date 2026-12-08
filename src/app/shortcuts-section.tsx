/** Preferences → Shortcuts: every app action with one or more rebindable key
 * combos. A click records a replacement, Delete removes, the plus button
 * appends, and a key can be dragged onto another action's row to move it or
 * dropped anywhere outside every row to unbind it. Bindings live in the
 * profile's YAML and a shared listener matches them in every window. */

import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { PlusIcon } from "lucide-react";
import { useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldContent,
  FieldGroup,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";
import {
  comboFromEvent,
  conflictedActions,
  formatShortcutParts,
  moveShortcut,
  SHORTCUT_ACTIONS,
  type ShortcutAction,
} from "./shortcuts";
import type { Prefs } from "./user-data";

/** The combo being dragged and the action that currently owns it. */
type DragBinding = { action: ShortcutAction; value: string };

const rowId = (action: ShortcutAction) => `aui-shortcut-row-${action}`;
const chipId = (action: ShortcutAction, value: string) =>
  `aui-shortcut-chip-${action}-${value}`;

/** Pixels a row accepts a drop above and below its own box, so the gaps
 * between rows count as the nearest row instead of delete space. */
const ROW_HIT_SLOP = 16;

/** A row only takes a drop under the pointer, but its box is inflated first;
 * releasing outside every inflated row still means unbind. */
const rowCollision: CollisionDetection = (args) => {
  const rects = new Map(args.droppableRects);
  for (const [id, rect] of rects) {
    rects.set(id, {
      ...rect,
      top: rect.top - ROW_HIT_SLOP,
      bottom: rect.bottom + ROW_HIT_SLOP,
      height: rect.height + ROW_HIT_SLOP * 2,
    });
  }
  return pointerWithin({ ...args, droppableRects: rects });
};

export function ShortcutsSection({
  prefs,
  onPrefsChange,
}: {
  prefs: Prefs;
  onPrefsChange: (prefs: Prefs) => void;
}) {
  const { t } = useTranslation();
  const [active, setActive] = useState<DragBinding | null>(null);
  const [overAction, setOverAction] = useState<ShortcutAction | null>(null);
  const sensors = useSensors(
    // Four pixels of travel keeps a plain click in record mode.
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
  );

  const setBindings = (action: ShortcutAction, bindings: string[]) =>
    onPrefsChange({
      ...prefs,
      shortcuts: { ...prefs.shortcuts, [action]: bindings },
    });

  const actionFromOver = (
    over: DragEndEvent["over"],
  ): ShortcutAction | null => {
    const action = over?.data.current?.action;
    return SHORTCUT_ACTIONS.find((candidate) => candidate === action) ?? null;
  };

  const onDragStart = (event: DragStartEvent) =>
    setActive((event.active.data.current as DragBinding | undefined) ?? null);

  const onDragOver = (event: DragOverEvent) =>
    setOverAction(actionFromOver(event.over));

  const onDragEnd = (event: DragEndEvent) => {
    const source = event.active.data.current as DragBinding | undefined;
    const target = actionFromOver(event.over);
    setActive(null);
    setOverAction(null);
    if (!source) return;
    const next = moveShortcut(
      prefs.shortcuts,
      source.action,
      source.value,
      target,
    );
    if (next !== prefs.shortcuts) onPrefsChange({ ...prefs, shortcuts: next });
  };

  const onDragCancel = () => {
    setActive(null);
    setOverAction(null);
  };

  // No row under the pointer means the release unbinds the combo.
  const deleting = active !== null && overAction === null;

  return (
    <FieldSet className="gap-3" data-slot="aui_shortcuts-section">
      <FieldLegend>{t("preferences.section.application")}</FieldLegend>
      <DndContext
        sensors={sensors}
        collisionDetection={rowCollision}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={onDragCancel}
      >
        <FieldGroup className="gap-3">
          {SHORTCUT_ACTIONS.map((action) => (
            <ShortcutRow
              key={action}
              action={action}
              values={prefs.shortcuts[action]}
              conflicts={conflictedActions(prefs.shortcuts, action)}
              highlight={
                active !== null &&
                active.action !== action &&
                overAction === action
              }
              onChange={(bindings) => setBindings(action, bindings)}
            />
          ))}
        </FieldGroup>
        <DragOverlay dropAnimation={null}>
          {active && (
            <div
              className={cn(
                "inline-flex h-8 min-w-16 cursor-grabbing items-center justify-center rounded-lg border bg-background px-2 shadow-md",
                deleting
                  ? "border-destructive [&_[data-slot=kbd]]:text-destructive"
                  : "border-border",
              )}
              data-slot="aui_preferences-shortcut-drag"
            >
              <ShortcutKeys value={active.value} />
            </div>
          )}
        </DragOverlay>
      </DndContext>
    </FieldSet>
  );
}

/** Keycap-sized pieces, one Kbd per part, shared by chips and the drag copy. */
function ShortcutKeys({ value }: { value: string }) {
  return (
    <KbdGroup>
      {formatShortcutParts(value).map((part, index) => (
        <Kbd key={`${part}-${index}`}>{part}</Kbd>
      ))}
    </KbdGroup>
  );
}

type Recording = number | "new" | null;

function ShortcutRow({
  action,
  values,
  conflicts,
  highlight,
  onChange,
}: {
  action: ShortcutAction;
  values: string[];
  conflicts: ShortcutAction[];
  highlight: boolean;
  onChange: (bindings: string[]) => void;
}) {
  const { t } = useTranslation();
  const [recording, setRecording] = useState<Recording>(null);
  const actionLabel = t(`preferences.shortcut.${action}`);
  const labelId = `aui-shortcut-label-${action}`;
  const { setNodeRef } = useDroppable({
    id: rowId(action),
    data: { action } satisfies { action: ShortcutAction },
  });

  const commit = (combo: string) => {
    const next =
      recording === "new"
        ? [...values, combo]
        : typeof recording === "number"
          ? values.map((value, index) => (index === recording ? combo : value))
          : values;
    onChange([...new Set(next)]);
    setRecording(null);
  };

  const onKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    slot: Recording,
  ) => {
    if (recording === null || recording !== slot) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      setRecording(null);
      return;
    }
    if (event.key === "Backspace" || event.key === "Delete") {
      if (typeof recording === "number")
        onChange(values.filter((_, index) => index !== recording));
      setRecording(null);
      return;
    }
    const combo = comboFromEvent(event.nativeEvent);
    if (!combo) return;
    commit(combo);
  };

  return (
    <div
      ref={setNodeRef}
      className={cn(
        "flex flex-col gap-1 rounded-xl transition-colors",
        highlight && "bg-foreground/5",
      )}
      data-slot={`aui_preferences-shortcut-${action}-row`}
    >
      <Field orientation="horizontal">
        <FieldContent>
          <FieldTitle id={labelId}>{actionLabel}</FieldTitle>
        </FieldContent>
        <div
          role="group"
          aria-labelledby={labelId}
          className="flex flex-wrap items-center justify-end gap-1"
        >
          {values.map((value, index) => (
            <ShortcutChip
              key={`${value}-${index}`}
              action={action}
              actionLabel={actionLabel}
              value={value}
              recording={recording === index}
              onRecord={() => setRecording(index)}
              onBlur={() =>
                setRecording((current) => (current === index ? null : current))
              }
              onKeyDown={(event) => onKeyDown(event, index)}
            />
          ))}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t("preferences.shortcut.add", { action: actionLabel })}
            data-recording={recording === "new" || undefined}
            data-slot={`aui_preferences-shortcut-add-${action}`}
            className="h-8 min-w-8 gap-1 px-2 font-normal"
            onClick={() => setRecording("new")}
            onBlur={() =>
              setRecording((current) => (current === "new" ? null : current))
            }
            onKeyDown={(event) => onKeyDown(event, "new")}
          >
            {recording === "new" ? (
              <span className="text-muted-foreground text-xs">
                {t("preferences.shortcut.recording")}
              </span>
            ) : (
              <PlusIcon className="size-3.5" />
            )}
          </Button>
        </div>
      </Field>
      {conflicts.length > 0 && (
        <p
          className="text-destructive text-sm"
          data-slot={`aui_preferences-shortcut-${action}-conflict`}
        >
          {t("preferences.shortcut.conflict", {
            actions: conflicts
              .map((other) => t(`preferences.shortcut.${other}`))
              .join(", "),
          })}
        </p>
      )}
    </div>
  );
}

/** A bound combo: clicking it records, dragging it moves or unbinds it. */
function ShortcutChip({
  action,
  actionLabel,
  value,
  recording,
  onRecord,
  onBlur,
  onKeyDown,
}: {
  action: ShortcutAction;
  actionLabel: string;
  value: string;
  recording: boolean;
  onRecord: () => void;
  onBlur: () => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => void;
}) {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: chipId(action, value),
    data: { action, value } satisfies DragBinding,
    // Recording must not turn a small pointer move into a drag.
    disabled: recording,
  });

  return (
    <Button
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      type="button"
      variant="outline"
      size="sm"
      aria-label={t("preferences.shortcut.record", { action: actionLabel })}
      data-recording={recording || undefined}
      data-slot={`aui_preferences-shortcut-${action}`}
      className={cn(
        "h-8 min-w-16 cursor-grab justify-center rounded-lg px-2 font-normal",
        isDragging && "opacity-40",
      )}
      onClick={onRecord}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
    >
      {recording ? (
        <span className="text-muted-foreground text-xs">
          {t("preferences.shortcut.recording")}
        </span>
      ) : (
        <ShortcutKeys value={value} />
      )}
    </Button>
  );
}
