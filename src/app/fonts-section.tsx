/** Preferences → Fonts: one CSS font-family stack per slot, applied live to
 *  the root variables; a reset restores the seeded stack. */

import { useTranslation } from "react-i18next";
import { RotateCcw } from "lucide-react";
import type { FC } from "react";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { cn } from "@/lib/utils";
import { mono } from "@/components/assistant-ui/elements/surfaces";
import { ChoicePicker } from "./choice-picker";
import { DEFAULT_PREFS } from "./defaults";
import { useFieldHistory } from "./field-history";
import type { Prefs } from "./user-data";

type FontSlot = Exclude<keyof Prefs["fonts"], "emoji">;

/** One slot's stack field; its own component so the undo/redo hook runs per
 * slot, outside the section's map. The reset button's write lands as one
 * undoable step through the hook's outside-change detection. */
const FontSlotInput: FC<{
  slot: FontSlot;
  value: string;
  onCommit: (value: string) => void;
}> = ({ slot, value, onCommit }) => {
  const history = useFieldHistory(`fonts:${slot}`, value, onCommit);
  return (
    <InputGroupInput
      id={`aui-font-${slot}`}
      value={value}
      {...history}
      className={cn(mono, "text-xs")}
      spellCheck={false}
      data-slot={`aui_preferences-font-${slot}`}
    />
  );
};

const GROUPS: { sectionKey: string; slots: FontSlot[] }[] = [
  {
    sectionKey: "preferences.section.interface",
    slots: ["sans", "serif"],
  },
  { sectionKey: "preferences.section.codeMath", slots: ["mono", "latex"] },
];

export function FontsSection({
  prefs,
  onPrefsChange,
}: {
  prefs: Prefs;
  onPrefsChange: (p: Prefs) => void;
}) {
  const { t } = useTranslation();
  const setFont = (slot: FontSlot, stack: string) =>
    onPrefsChange({ ...prefs, fonts: { ...prefs.fonts, [slot]: stack } });

  return (
    <div className="flex flex-col gap-5" data-slot="aui_fonts-section">
      {GROUPS.map((group) => (
        <FieldSet key={group.sectionKey} className="gap-3">
          <FieldLegend>{t(group.sectionKey)}</FieldLegend>
          <FieldGroup className="gap-3">
            {group.sectionKey === "preferences.section.interface" && (
              <Field orientation="horizontal">
                <FieldLabel htmlFor="aui-font-emoji">
                  {t("preferences.fonts.emoji")}
                </FieldLabel>
                <ChoicePicker
                  id="aui-font-emoji"
                  value={prefs.fonts.emoji}
                  items={[
                    {
                      value: "twemoji",
                      label: t("preferences.fonts.emoji.twemoji"),
                    },
                    {
                      value: "system",
                      label: t("preferences.fonts.emoji.system"),
                    },
                  ]}
                  onValueChange={(value) =>
                    onPrefsChange({
                      ...prefs,
                      fonts: {
                        ...prefs.fonts,
                        emoji: value as Prefs["fonts"]["emoji"],
                      },
                    })
                  }
                  dataSlot="aui_preferences-font-emoji"
                />
              </Field>
            )}
            {group.slots.map((slot) => (
              <Field key={slot} orientation="horizontal">
                <FieldLabel htmlFor={`aui-font-${slot}`}>
                  {t(`preferences.fonts.${slot}`)}
                </FieldLabel>
                <InputGroup className="w-full max-w-md">
                  <FontSlotInput
                    slot={slot}
                    value={prefs.fonts[slot]}
                    onCommit={(v) => setFont(slot, v)}
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton
                      size="icon-xs"
                      aria-label={t("preferences.fonts.reset")}
                      onClick={() => setFont(slot, DEFAULT_PREFS.fonts[slot])}
                    >
                      <RotateCcw />
                    </InputGroupButton>
                  </InputGroupAddon>
                </InputGroup>
              </Field>
            ))}
          </FieldGroup>
        </FieldSet>
      ))}
    </div>
  );
}
