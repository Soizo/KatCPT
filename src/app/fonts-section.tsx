/** Preferences → Fonts: one CSS font-family stack per slot, applied live to
 *  the root variables; a reset restores the seeded stack. The emoji slot is a
 *  mode picker — bundled Twemoji images, the platform font, or a custom stack
 *  (the stack row only appears in custom mode). */

import { Fragment } from "react";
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
import { ChoicePicker } from "./choice-picker";
import { DEFAULT_PREFS } from "./defaults";
import { EmojiField } from "./emoji-field";
import type { EmojiMode } from "./emoji-mode";
import type { Prefs } from "./user-data";

type FontSlot = keyof Prefs["fonts"];
type StackSlot = Exclude<FontSlot, "emoji">;

const GROUPS: { sectionKey: string; slots: FontSlot[] }[] = [
  {
    sectionKey: "preferences.section.interface",
    slots: ["sans", "serif", "emoji"],
  },
  { sectionKey: "preferences.section.codeMath", slots: ["mono", "latex"] },
];

const EMOJI_MODES: { value: EmojiMode; labelKey: string }[] = [
  { value: "twemoji", labelKey: "preferences.fonts.emoji.twemoji" },
  { value: "system", labelKey: "preferences.fonts.emoji.system" },
  { value: "font", labelKey: "preferences.fonts.emoji.custom" },
];

export function FontsSection({
  prefs,
  onPrefsChange,
}: {
  prefs: Prefs;
  onPrefsChange: (p: Prefs) => void;
}) {
  const { t } = useTranslation();
  const setFont = (slot: StackSlot, stack: string) =>
    onPrefsChange({ ...prefs, fonts: { ...prefs.fonts, [slot]: stack } });
  const setEmoji = (emoji: Prefs["fonts"]["emoji"]) =>
    onPrefsChange({ ...prefs, fonts: { ...prefs.fonts, emoji } });

  return (
    <div className="flex flex-col gap-5" data-slot="aui_fonts-section">
      {GROUPS.map((group) => (
        <FieldSet key={group.sectionKey} className="gap-3">
          <FieldLegend>{t(group.sectionKey)}</FieldLegend>
          <FieldGroup className="gap-3">
            {group.slots.map((slot) =>
              slot === "emoji" ? (
                <Fragment key={slot}>
                  <Field orientation="horizontal">
                    <FieldLabel htmlFor="aui-font-emoji">
                      {t("preferences.fonts.emoji")}
                    </FieldLabel>
                    <ChoicePicker
                      id="aui-font-emoji"
                      value={prefs.fonts.emoji.mode}
                      items={EMOJI_MODES.map((mode) => ({
                        value: mode.value,
                        label: t(mode.labelKey),
                      }))}
                      onValueChange={(value) =>
                        setEmoji({
                          ...prefs.fonts.emoji,
                          mode: value as EmojiMode,
                        })
                      }
                      label={t("preferences.fonts.emoji")}
                      dataSlot="aui_preferences-font-emoji"
                    />
                  </Field>
                  {prefs.fonts.emoji.mode === "font" && (
                    <Field orientation="horizontal">
                      <FieldLabel htmlFor="aui-font-emoji-stack">
                        {t("preferences.fonts.emojiStack")}
                      </FieldLabel>
                      <InputGroup className="w-full max-w-md">
                        <EmojiField
                          value={prefs.fonts.emoji.stack}
                          className="min-w-0 flex-1 self-stretch"
                        >
                          <InputGroupInput
                            id="aui-font-emoji-stack"
                            value={prefs.fonts.emoji.stack}
                            onChange={(e) =>
                              setEmoji({
                                ...prefs.fonts.emoji,
                                stack: e.target.value,
                              })
                            }
                            className={cn(mono, "text-xs h-full pr-1.5")}
                            spellCheck={false}
                            data-slot="aui_preferences-font-emoji-stack"
                          />
                        </EmojiField>
                        <InputGroupAddon align="inline-end">
                          <InputGroupButton
                            size="icon-xs"
                            aria-label={t("preferences.fonts.reset")}
                            onClick={() =>
                              setEmoji({
                                ...prefs.fonts.emoji,
                                stack: DEFAULT_PREFS.fonts.emoji.stack,
                              })
                            }
                          >
                            <RotateCcw />
                          </InputGroupButton>
                        </InputGroupAddon>
                      </InputGroup>
                    </Field>
                  )}
                </Fragment>
              ) : (
                <Field key={slot} orientation="horizontal">
                  <FieldLabel htmlFor={`aui-font-${slot}`}>
                    {t(`preferences.fonts.${slot}`)}
                  </FieldLabel>
                  <InputGroup className="w-full max-w-md">
                    <EmojiField
                      value={prefs.fonts[slot]}
                      className="min-w-0 flex-1 self-stretch"
                    >
                      <InputGroupInput
                        id={`aui-font-${slot}`}
                        value={prefs.fonts[slot]}
                        onChange={(e) => setFont(slot, e.target.value)}
                        className={cn(mono, "text-xs h-full pr-1.5")}
                        spellCheck={false}
                        data-slot={`aui_preferences-font-${slot}`}
                      />
                    </EmojiField>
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
              ),
            )}
          </FieldGroup>
        </FieldSet>
      ))}
    </div>
  );
}
