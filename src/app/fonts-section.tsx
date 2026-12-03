/** Preferences → Fonts: one CSS font-family stack per slot, applied live to
 * the root variables; a reset restores the seeded stack. */

import { useTranslation } from "react-i18next";
import { RotateCcw } from "lucide-react";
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
import { DEFAULT_PREFS } from "./defaults";
import type { Prefs } from "./user-data";

type FontSlot = keyof Prefs["fonts"];

const GROUPS: { sectionKey: string; slots: FontSlot[] }[] = [
  {
    sectionKey: "preferences.section.interface",
    slots: ["sans", "serif", "emoji"],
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
    <div className="flex flex-col gap-4" data-slot="aui_fonts-section">
      {GROUPS.map((group) => (
        <FieldSet key={group.sectionKey} className="gap-3">
          <FieldLegend className="mb-0">{t(group.sectionKey)}</FieldLegend>
          <FieldGroup className="gap-3">
            {group.slots.map((slot) => (
              <Field key={slot} orientation="horizontal">
                <FieldLabel htmlFor={`aui-font-${slot}`}>
                  {t(`preferences.fonts.${slot}`)}
                </FieldLabel>
                <InputGroup className="w-full max-w-md">
                  <InputGroupInput
                    id={`aui-font-${slot}`}
                    value={prefs.fonts[slot]}
                    onChange={(e) => setFont(slot, e.target.value)}
                    className={cn(mono, "text-xs")}
                    spellCheck={false}
                    data-slot={`aui_preferences-font-${slot}`}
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
