/** Preferences → Shortcuts: explicit click-to-record, add, and remove controls.
 * No drag-to-unbind gesture; bindings use stock buttons. */

import { PlusIcon, Trash2Icon } from "lucide-react";
import { useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Field,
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
  SHORTCUT_ACTIONS,
  shortcutRejectedReason,
  type ShortcutAction,
} from "./shortcuts";
import type { Prefs } from "./user-data";

type Recording = number | "new" | null;

export function ShortcutsSection({
  prefs,
  onPrefsChange,
}: {
  prefs: Prefs;
  onPrefsChange: (prefs: Prefs) => void;
}) {
  const { t } = useTranslation();
  const commit = (
    action: ShortcutAction,
    bindings: string[],
    claimedCombo?: string,
  ) => {
    const shortcuts = { ...prefs.shortcuts };
    if (claimedCombo) {
      for (const other of SHORTCUT_ACTIONS) {
        if (other !== action)
          shortcuts[other] = shortcuts[other].filter(
            (value) => value !== claimedCombo,
          );
      }
    }
    shortcuts[action] = [...new Set(bindings)];
    onPrefsChange({ ...prefs, shortcuts });
  };

  return (
    <FieldSet className="gap-3" data-slot="aui_shortcuts-section">
      <FieldLegend>{t("preferences.section.application")}</FieldLegend>
      <FieldGroup className="gap-3">
        {SHORTCUT_ACTIONS.map((action) => (
          <ShortcutRow
            key={action}
            action={action}
            values={prefs.shortcuts[action]}
            conflicts={conflictedActions(prefs.shortcuts, action)}
            onCommit={(bindings, claimed) => commit(action, bindings, claimed)}
          />
        ))}
      </FieldGroup>
    </FieldSet>
  );
}

function ShortcutRow({
  action,
  values,
  conflicts,
  onCommit,
}: {
  action: ShortcutAction;
  values: string[];
  conflicts: ShortcutAction[];
  onCommit: (bindings: string[], claimedCombo?: string) => void;
}) {
  const { t } = useTranslation();
  const [recording, setRecording] = useState<Recording>(null);
  const [rejected, setRejected] = useState(false);
  const labelId = `aui-shortcut-label-${action}`;
  const actionLabel = t(`preferences.shortcut.${action}`);

  const commit = (combo: string) => {
    setRejected(false);
    const next =
      recording === "new"
        ? [...values, combo]
        : typeof recording === "number"
          ? values.map((value, index) => (index === recording ? combo : value))
          : values;
    onCommit(next, combo);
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
      setRejected(false);
      setRecording(null);
      return;
    }
    if (event.key === "Backspace" || event.key === "Delete") {
      setRejected(false);
      if (typeof recording === "number")
        onCommit(values.filter((_, index) => index !== recording));
      setRecording(null);
      return;
    }
    const combo = comboFromEvent(event.nativeEvent);
    if (combo) {
      commit(combo);
      return;
    }
    if (shortcutRejectedReason(event.nativeEvent)) setRejected(true);
  };

  return (
    <div
      className="flex flex-col gap-1 rounded-xl"
      data-slot={`aui_preferences-shortcut-${action}-row`}
    >
      <Field orientation="horizontal">
        <FieldTitle id={labelId}>{actionLabel}</FieldTitle>
        <div
          role="group"
          aria-labelledby={labelId}
          className="flex flex-wrap items-center justify-end gap-1"
        >
          {values.map((value, index) => (
            <div key={`${value}-${index}`} className="flex items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={t("preferences.shortcut.record", {
                  action: actionLabel,
                })}
                data-recording={recording === index || undefined}
                data-slot={`aui_preferences-shortcut-${action}`}
                className={cn(
                  "h-8 min-w-16 justify-center rounded-lg px-2 font-normal",
                  recording === index && "border-ring",
                )}
                onClick={() => {
                  setRejected(false);
                  setRecording((current) => (current === index ? null : index));
                }}
                onBlur={() =>
                  setRecording((current) =>
                    current === index ? null : current,
                  )
                }
                onKeyDown={(event) => onKeyDown(event, index)}
              >
                {recording === index ? (
                  <span className="text-muted-foreground text-xs">
                    {t("preferences.shortcut.recording")}
                  </span>
                ) : (
                  <ShortcutKeys value={value} />
                )}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`${t("action.remove")}: ${actionLabel} ${formatShortcutParts(value).join("")}`}
                data-slot={`aui_preferences-shortcut-remove-${action}-${index}`}
                onClick={() =>
                  onCommit(values.filter((_, item) => item !== index))
                }
              >
                <Trash2Icon />
              </Button>
            </div>
          ))}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t("preferences.shortcut.add", { action: actionLabel })}
            data-recording={recording === "new" || undefined}
            data-slot={`aui_preferences-shortcut-add-${action}`}
            className="h-8 min-w-8 gap-1 px-2 font-normal"
            onClick={() => {
              setRejected(false);
              setRecording((current) => (current === "new" ? null : "new"));
            }}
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
      {rejected && (
        <p className="text-destructive text-sm" role="alert">
          {t("preferences.shortcut.invalid")}
        </p>
      )}
    </div>
  );
}

function ShortcutKeys({ value }: { value: string }) {
  return (
    <KbdGroup>
      {formatShortcutParts(value).map((part, index) => (
        <Kbd key={`${part}-${index}`}>{part}</Kbd>
      ))}
    </KbdGroup>
  );
}
