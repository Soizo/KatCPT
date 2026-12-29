import { useTranslation } from "react-i18next";

/** Approved settings help text. Adding a key requires explicit user approval
 * (AGENTS.md). Never pass free-text row descriptions from call sites. */
const HELP_KEYS = {
  backupScope: "settings.help.backupScope",
  appearanceFollow: "settings.help.appearanceFollow",
  externalEditor: "settings.help.externalEditor",
} as const;

export type SettingHelpKey = keyof typeof HELP_KEYS;

export function SettingHelp({ helpKey }: { helpKey: SettingHelpKey }) {
  const { t } = useTranslation();
  return (
    <p
      className="text-muted-foreground text-xs"
      data-slot="aui_setting-help"
      data-help-key={helpKey}
    >
      {t(HELP_KEYS[helpKey])}
    </p>
  );
}
