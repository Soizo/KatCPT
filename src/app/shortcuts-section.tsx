/** Preferences → Shortcuts: every app action with one or more rebindable key
 * combos. Clicking a chip records a replacement, Delete removes it, and the
 * plus button appends. Bindings live in the profile's YAML and a shared
 * listener matches them in every window. */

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
import {
  comboFromEvent,
  conflictedActions,
  formatShortcutParts,
  SHORTCUT_ACTIONS,
  type ShortcutAction,
} from "./shortcuts";
import type { Prefs } from "./user-data";

export function ShortcutsSection({
  prefs,
  onPrefsChange,
}: {
  prefs: Prefs;
  onPrefsChange: (prefs: Prefs) => void;
}) {
  const { t } = useTranslation();
  const setBindings = (action: ShortcutAction, bindings: string[]) =>
    onPrefsChange({
      ...prefs,
      shortcuts: { ...prefs.shortcuts, [action]: bindings },
    });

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
            onChange={(bindings) => setBindings(action, bindings)}
          />
        ))}
      </FieldGroup>
    </FieldSet>
  );
}

type Recording = number | "new" | null;

function ShortcutRow({
  action,
  values,
  conflicts,
  onChange,
}: {
  action: ShortcutAction;
  values: string[];
  conflicts: ShortcutAction[];
  onChange: (bindings: string[]) => void;
}) {
  const { t } = useTranslation();
  const [recording, setRecording] = useState<Recording>(null);
  const actionLabel = t(`preferences.shortcut.${action}`);
  const labelId = `aui-shortcut-label-${action}`;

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

  const onKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (recording === null) return;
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
      className="flex flex-col gap-1"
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
            <Button
              key={`${value}-${index}`}
              type="button"
              variant="outline"
              size="sm"
              aria-label={t("preferences.shortcut.record", {
                action: actionLabel,
              })}
              data-recording={recording === index || undefined}
              data-slot={`aui_preferences-shortcut-${action}`}
              className="h-8 min-w-16 justify-center rounded-lg px-2 font-normal"
              onClick={() => setRecording(index)}
              onBlur={() =>
                setRecording((current) => (current === index ? null : current))
              }
              onKeyDown={onKeyDown}
            >
              {recording === index ? (
                <span className="text-muted-foreground text-xs">
                  {t("preferences.shortcut.recording")}
                </span>
              ) : (
                <KbdGroup>
                  {formatShortcutParts(value).map((part, partIndex) => (
                    <Kbd key={`${part}-${partIndex}`}>{part}</Kbd>
                  ))}
                </KbdGroup>
              )}
            </Button>
          ))}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t("preferences.shortcut.add", { action: actionLabel })}
            data-recording={recording === "new" || undefined}
            data-slot={`aui_preferences-shortcut-add-${action}`}
            className="h-8 gap-1 px-2 font-normal"
            onClick={() => setRecording("new")}
            onBlur={() =>
              setRecording((current) => (current === "new" ? null : current))
            }
            onKeyDown={onKeyDown}
          >
            {recording === "new" ? (
              <span className="text-muted-foreground text-xs">
                {t("preferences.shortcut.recording")}
              </span>
            ) : (
              <>
                <PlusIcon className="size-3.5" />
                <span>{t("preferences.shortcut.addShort")}</span>
              </>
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
