/** Preferences → Service Agents: helpers that run for the profile instead of
 * inside a chat. The Namer names sessions; its model and automatic switch
 * live here. Form rows use Field, the same shape as This Agent. */

import { useMemo, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import {
  Field,
  FieldContent,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { buildModelGroups, ModelPicker } from "./model-selector";
import { readCatalog, subscribeCatalog } from "./model-catalog";
import {
  readPrefs,
  readProviders,
  subscribeUserData,
  writePrefs,
  type Prefs,
} from "./user-data";

export function ServiceAgentsSection() {
  const { t } = useTranslation();
  const prefs = useSyncExternalStore(subscribeUserData, readPrefs);
  const providers = useSyncExternalStore(subscribeUserData, readProviders);
  const catalog = useSyncExternalStore(subscribeCatalog, readCatalog);
  const groups = useMemo(
    () => buildModelGroups(providers, catalog, t),
    [providers, catalog, t],
  );
  const namer = prefs.services.namer;

  /** Read the live store so a write never lands on a stale render. */
  const updateNamer = (patch: Partial<Prefs["services"]["namer"]>) => {
    const current = readPrefs();
    writePrefs({
      ...current,
      services: {
        ...current.services,
        namer: { ...current.services.namer, ...patch },
      },
    });
  };

  return (
    <div className="flex flex-col gap-5" data-slot="aui_service-agents-section">
      <FieldSet className="gap-3">
        <FieldLegend>{t("preferences.service.namer")}</FieldLegend>
        <FieldGroup className="gap-3">
          <Field orientation="horizontal">
            <FieldContent>
              <FieldTitle>{t("preferences.service.model")}</FieldTitle>
            </FieldContent>
            <ModelPicker
              groups={groups}
              value={namer.model?.value}
              // No default pick: until the Namer has a model, titles come
              // from the first user message and the trigger says so.
              defaultValue=""
              effort={namer.model?.effort ?? ""}
              onValueChange={(value) =>
                updateNamer({
                  model: {
                    value,
                    ...(namer.model?.effort
                      ? { effort: namer.model.effort }
                      : {}),
                  },
                })
              }
              onEffortChange={(effort) =>
                updateNamer({
                  model: {
                    value:
                      namer.model?.value ??
                      groups.flatMap((group) => group.models)[0]?.id ??
                      "",
                    ...(effort ? { effort } : {}),
                  },
                })
              }
            />
          </Field>
          <Field orientation="horizontal" className="justify-between">
            <FieldLabel htmlFor="aui-service-namer-auto">
              {t("preferences.service.namer.auto")}
            </FieldLabel>
            <Switch
              id="aui-service-namer-auto"
              checked={namer.auto}
              onCheckedChange={(auto) => updateNamer({ auto })}
              data-slot="aui_service-namer-auto"
            />
          </Field>
        </FieldGroup>
      </FieldSet>
    </div>
  );
}
