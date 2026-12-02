/** Preferences → Fonts: one CSS font-family stack per slot, applied live to
 * the root variables; a reset restores the seeded stack. */

import { useTranslation } from "react-i18next";
import { RotateCcw } from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item";
import { TooltipIconButton } from "@/components/assistant-ui/elements/tooltip-icon-button";
import { DEFAULT_PREFS } from "./defaults";
import type { Prefs } from "./user-data";

const SLOTS = ["sans", "mono", "serif", "latex", "emoji"] as const;

export function FontsSection({
  prefs,
  onPrefsChange,
}: {
  prefs: Prefs;
  onPrefsChange: (p: Prefs) => void;
}) {
  const { t } = useTranslation();
  const setFont = (slot: keyof Prefs["fonts"], stack: string) =>
    onPrefsChange({ ...prefs, fonts: { ...prefs.fonts, [slot]: stack } });

  return (
    <div className="flex flex-col gap-4" data-slot="aui_fonts-section">
      <p className="text-muted-foreground text-xs">
        {t("preferences.fonts.hint")}
      </p>
      <ItemGroup>
        {SLOTS.map((slot) => (
          <Item key={slot} variant="outline">
            <ItemContent>
              <ItemTitle>{t(`preferences.fonts.${slot}`)}</ItemTitle>
              <Input
                value={prefs.fonts[slot]}
                onChange={(e) => setFont(slot, e.target.value)}
                className="mt-2 w-full font-mono text-xs"
                aria-label={t(`preferences.fonts.${slot}`)}
                data-slot={`aui_preferences-font-${slot}`}
                spellCheck={false}
              />
            </ItemContent>
            <ItemActions>
              <TooltipIconButton
                tooltip={t("preferences.fonts.reset")}
                onClick={() => setFont(slot, DEFAULT_PREFS.fonts[slot])}
                aria-label={t("preferences.fonts.reset")}
              >
                <RotateCcw />
              </TooltipIconButton>
            </ItemActions>
          </Item>
        ))}
      </ItemGroup>
    </div>
  );
}
