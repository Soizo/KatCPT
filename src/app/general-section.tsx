/** Preferences → General: interface controls and conversation behavior.
 *  Only `APPEARANCE_FIELDS` members (`theme`, `language`, etc.) lock while
 *  following another Profile's appearance — `sidebarCollapsed` and
 *  `autoCompact` are per-Profile settings and always stay editable. */

import { useTranslation } from "react-i18next";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { Prefs, Profile } from "./user-data-schema";
import { LOCALES } from "./i18n";
import { wouldFollowCycle } from "./profile-appearance";
import { ChoicePicker } from "./choice-picker";
import { SettingHelp } from "./setting-help";
import { PreferencesSection } from "./preferences-section";

const INDEPENDENT_APPEARANCE = "__independent__";

export function GeneralSection({
  prefs,
  profiles,
  targetProfileId,
  onPrefsChange,
  onAppearanceFollowChange,
}: {
  prefs: Prefs;
  profiles: Profile[];
  targetProfileId: string;
  onPrefsChange: (prefs: Prefs) => void;
  onAppearanceFollowChange: (sourceId: string | null) => void;
}) {
  const { t } = useTranslation();
  const isFollowingAppearance = Boolean(prefs.appearanceSourceId);
  const followCandidates = profiles.filter(
    (p) =>
      p.id !== targetProfileId &&
      !wouldFollowCycle(profiles, targetProfileId, p.id),
  );

  return (
    <>
      <PreferencesSection title={t("preferences.section.interface")} card>
        <FieldGroup className="gap-3">
          <fieldset
            disabled={isFollowingAppearance}
            className={cn(
              "contents",
              isFollowingAppearance && "pointer-events-none opacity-60",
            )}
          >
            <Field orientation="horizontal" className="justify-between">
              <FieldLabel htmlFor="aui-preferences-theme">
                {t("preferences.theme")}
              </FieldLabel>
              <ChoicePicker
                id="aui-preferences-theme"
                label={t("preferences.theme")}
                dataSlot="aui_preferences-theme"
                value={prefs.theme}
                items={[
                  { value: "system", label: t("preferences.theme.system") },
                  { value: "light", label: t("preferences.theme.light") },
                  { value: "dark", label: t("preferences.theme.dark") },
                ]}
                onValueChange={(value) => {
                  if (isFollowingAppearance) return;
                  onPrefsChange({
                    ...prefs,
                    theme: value as Prefs["theme"],
                  });
                }}
              />
            </Field>
            <Field orientation="horizontal" className="justify-between">
              <FieldLabel htmlFor="aui-preferences-language">
                {t("preferences.language")}
              </FieldLabel>
              <ChoicePicker
                id="aui-preferences-language"
                label={t("preferences.language")}
                value={prefs.language}
                items={LOCALES.map((locale) => ({
                  value: locale.id,
                  label: locale.name,
                }))}
                onValueChange={(value) => {
                  if (isFollowingAppearance) return;
                  onPrefsChange({
                    ...prefs,
                    language: value as Prefs["language"],
                  });
                }}
              />
            </Field>
          </fieldset>

          <Field orientation="horizontal" className="justify-between">
            <FieldLabel htmlFor="aui-preferences-sidebar-collapsed">
              {t("preferences.startCollapsed")}
            </FieldLabel>
            <Switch
              id="aui-preferences-sidebar-collapsed"
              checked={prefs.sidebarCollapsed}
              onCheckedChange={(value) =>
                onPrefsChange({ ...prefs, sidebarCollapsed: value })
              }
              data-slot="aui_preferences-switch"
            />
          </Field>

          <Field
            orientation="horizontal"
            className="justify-between"
            data-slot="aui_preferences-appearance-follow-row"
          >
            <FieldLabel htmlFor="aui-preferences-appearance-follow">
              {t("profile.appearanceLabel")}
            </FieldLabel>
            <ChoicePicker
              id="aui-preferences-appearance-follow"
              label={t("profile.appearanceLabel")}
              dataSlot="aui_preferences-appearance-follow"
              value={prefs.appearanceSourceId ?? INDEPENDENT_APPEARANCE}
              items={[
                {
                  value: INDEPENDENT_APPEARANCE,
                  label: t("profile.appearanceIndependent"),
                },
                ...followCandidates.map((p) => ({
                  value: p.id,
                  label: p.name,
                })),
              ]}
              onValueChange={(value) => {
                onAppearanceFollowChange(
                  value === INDEPENDENT_APPEARANCE ? null : value,
                );
              }}
            />
          </Field>
          {isFollowingAppearance && <SettingHelp helpKey="appearanceFollow" />}
        </FieldGroup>
      </PreferencesSection>

      <PreferencesSection title={t("preferences.section.conversation")} card>
        <Field orientation="horizontal" className="justify-between">
          <FieldLabel htmlFor="aui-preferences-auto-compact">
            {t("preferences.autoCompact")}
          </FieldLabel>
          <Switch
            id="aui-preferences-auto-compact"
            checked={prefs.autoCompact}
            onCheckedChange={(value) =>
              onPrefsChange({ ...prefs, autoCompact: value })
            }
            data-slot="aui_preferences-auto-compact"
          />
        </Field>
      </PreferencesSection>
    </>
  );
}
