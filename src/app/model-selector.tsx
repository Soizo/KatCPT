import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { useAui } from "@assistant-ui/react";
import {
  ModelSelectorRoot,
  ModelSelectorTrigger,
  ModelSelectorContent,
  ModelSelectorSearch,
  ModelSelectorList,
  ModelSelectorEmpty,
  ModelSelectorGroup,
  ModelSelectorItem,
  ModelSelectorEffort,
  type ModelOption,
} from "@/components/assistant-ui/elements/model-selector.aui";
import { useModelSelectorContext } from "@/components/assistant-ui/elements/model-selector";
import { DEMO } from "./defaults";
import { readCatalog, subscribeCatalog } from "./model-catalog";
import { readProviders, subscribeUserData } from "./user-data";

/** Composer model picker: the built-in Demo provider plus every enabled
 * model of every enabled provider, grouped by provider. Option ids are
 * `providerId/modelId` so the same model id on two providers stays distinct;
 * the selection registers as context.config and is never persisted. */
export function ComposerModelSelector() {
  const { t } = useTranslation();
  const providers = useSyncExternalStore(subscribeUserData, readProviders);
  const catalog = useSyncExternalStore(subscribeCatalog, readCatalog);

  const groups = useMemo(() => {
    const demo = {
      heading: DEMO.name,
      models: [
        {
          id: `${DEMO.providerId}/${DEMO.modelId}`,
          name: DEMO.name,
          description: t("model.desc.demo"),
          keywords: [DEMO.name],
        },
      ] as ModelOption[],
    };
    const real = providers
      .filter((p) => p.enabled)
      .map((p) => {
        const known = catalog.providers.find((c) => c.id === p.id);
        return {
          heading: p.name,
          models: p.models
            .filter((m) => m.enabled)
            .map((m) => {
              const info = known?.models.find((x) => x.id === m.id);
              return {
                id: `${p.id}/${m.id}`,
                name: info?.name ?? m.id,
                keywords: [p.name],
                efforts: info?.efforts?.map((id) => ({
                  id,
                  name: t(`model.effort.${id}`, { defaultValue: id }),
                })),
              } as ModelOption;
            }),
        };
      })
      .filter((g) => g.models.length > 0);
    return [demo, ...real];
  }, [providers, catalog, t]);

  const models = groups.flatMap((g) => g.models);

  return (
    <ModelSelectorRoot
      models={models}
      defaultValue={models[0]?.id}
      defaultEffort="medium"
    >
      <ModelContextRegistration />
      <ModelSelectorTrigger variant="ghost" size="sm" />
      <ModelSelectorContent searchable>
        <ModelSelectorSearch />
        <ModelSelectorList>
          <ModelSelectorEmpty />
          {groups.map((group) => (
            <ModelSelectorGroup key={group.heading} heading={group.heading}>
              {group.models.map((model) => (
                <ModelSelectorItem key={model.id} model={model} />
              ))}
            </ModelSelectorGroup>
          ))}
        </ModelSelectorList>
        <ModelSelectorEffort label={t("model.effort")} />
      </ModelSelectorContent>
    </ModelSelectorRoot>
  );
}

/** Registers the selection with assistant-ui's ModelContext system, so the
 * adapter receives it as `context.config` on every run. */
function ModelContextRegistration() {
  const { value, effort } = useModelSelectorContext();
  const aui = useAui();

  useEffect(() => {
    if (value === undefined) return;
    // Model ids may contain slashes (OpenRouter); provider ids never do.
    const slash = value.indexOf("/");
    const providerId = value.slice(0, slash);
    const modelId = value.slice(slash + 1);
    const config = {
      config: {
        providerId,
        modelId,
        modelName: modelId,
        ...(effort !== undefined ? { reasoningEffort: effort } : undefined),
      },
    };
    return aui.modelContext.register({
      getModelContext: () => config,
    });
  }, [aui, value, effort]);

  return null;
}
