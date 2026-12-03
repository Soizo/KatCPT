/** Preferences → Shortcuts: every app action with a rebindable key combo.
 * Clicking a combo records the next key press; the bindings live in the
 * profile's YAML and a shared listener matches them on both windows. */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import {
  comboFromEvent,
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
  const setShortcut = (action: ShortcutAction, combo: string) =>
    onPrefsChange({
      ...prefs,
      shortcuts: { ...prefs.shortcuts, [action]: combo },
    });

  return (
    <FieldSet className="gap-3" data-slot="aui_shortcuts-section">
      <FieldLegend>{t("preferences.section.application")}</FieldLegend>
      <FieldGroup className="gap-3">
        {SHORTCUT_ACTIONS.map((action) => (
          <Field key={action} orientation="horizontal">
            <FieldLabel htmlFor={`aui-shortcut-${action}`}>
              {t(`preferences.shortcut.${action}`)}
            </FieldLabel>
            <ShortcutRecorder
              id={`aui-shortcut-${action}`}
              action={action}
              value={prefs.shortcuts[action]}
              onChange={(combo) => setShortcut(action, combo)}
            />
          </Field>
        ))}
      </FieldGroup>
    </FieldSet>
  );
}

/** A click starts recording; the next complete combo replaces the binding.
 * Escape cancels, and a press without a primary modifier is ignored so a
 * shortcut cannot swallow ordinary typing. */
function ShortcutRecorder({
  id,
  action,
  value,
  onChange,
}: {
  id: string;
  action: ShortcutAction;
  value: string;
  onChange: (combo: string) => void;
}) {
  const { t } = useTranslation();
  const [recording, setRecording] = useState(false);
  const actionLabel = t(`preferences.shortcut.${action}`);

  return (
    <Button
      id={id}
      type="button"
      variant="outline"
      size="sm"
      aria-label={t("preferences.shortcut.record", { action: actionLabel })}
      data-recording={recording || undefined}
      data-slot={`aui_preferences-shortcut-${action}`}
      className="h-8 min-w-16 justify-center rounded-lg px-2 font-normal"
      onClick={() => setRecording((on) => !on)}
      onBlur={() => setRecording(false)}
      onKeyDown={(event) => {
        if (!recording) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "Escape") {
          setRecording(false);
          return;
        }
        const combo = comboFromEvent(event.nativeEvent);
        if (!combo) return;
        onChange(combo);
        setRecording(false);
      }}
    >
      {recording ? (
        <span className="text-muted-foreground text-xs">
          {t("preferences.shortcut.recording")}
        </span>
      ) : (
        <KbdGroup>
          {formatShortcutParts(value).map((part, index) => (
            <Kbd key={`${part}-${index}`}>{part}</Kbd>
          ))}
        </KbdGroup>
      )}
    </Button>
  );
}
