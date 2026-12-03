/** Preferences → Fonts: one CSS font-family stack per slot, applied live to
 * the root variables; a reset restores the seeded stack. Section groups keep
 * the five slots on one line each. */

import { useTranslation } from "react-i18next";
import { RotateCcw } from "lucide-react";
import { Input } from "@/components/ui/input";
import { TooltipIconButton } from "@/components/assistant-ui/elements/tooltip-icon-button";
import { cn } from "@/lib/utils";
import { mono } from "@/components/assistant-ui/elements/surfaces";
import { DEFAULT_PREFS } from "./defaults";
import { SettingsCard, SettingsRow, SettingsSection } from "./settings-section";
import type { Prefs } from "./user-data";

type FontSlot = keyof Prefs["fonts"];

const GROUPS: { sectionKey: string; slots: FontSlot[] }[] = [
  { sectionKey: "preferences.section.interface", slots: ["sans", "serif"] },
  { sectionKey: "preferences.section.codeMath", slots: ["mono", "latex"] },
  { sectionKey: "preferences.section.emoji", slots: ["emoji"] },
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
    <div className="flex flex-col gap-3" data-slot="aui_fonts-section">
      <p className="text-muted-foreground text-xs">
        {t("preferences.fonts.hint")}
      </p>
      {GROUPS.map((group) => (
        <SettingsSection key={group.sectionKey} title={t(group.sectionKey)}>
          <SettingsCard>
            {group.slots.map((slot) => (
              <SettingsRow key={slot} label={t(`preferences.fonts.${slot}`)}>
                <Input
                  value={prefs.fonts[slot]}
                  onChange={(e) => setFont(slot, e.target.value)}
                  className={cn(mono, "h-8 min-w-0 flex-1 text-xs")}
                  aria-label={t(`preferences.fonts.${slot}`)}
                  data-slot={`aui_preferences-font-${slot}`}
                  spellCheck={false}
                />
                <TooltipIconButton
                  tooltip={t("preferences.fonts.reset")}
                  onClick={() => setFont(slot, DEFAULT_PREFS.fonts[slot])}
                  aria-label={t("preferences.fonts.reset")}
                >
                  <RotateCcw />
                </TooltipIconButton>
              </SettingsRow>
            ))}
          </SettingsCard>
        </SettingsSection>
      ))}
    </div>
  );
}
