import { useEffect, useMemo } from "react";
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

/** Demo catalog, grouped by provider. Keywords let search match provider
 * names. Descriptions and effort names are i18n keys, resolved at render;
 * provider and model names are fixed product names and stay literal. */
const PROVIDERS: { heading: string; models: ModelOption[] }[] = [
  {
    heading: "OpenAI",
    models: [
      {
        id: "gpt-6-luna",
        name: "GPT-6 Luna",
        description: "model.desc.fast",
        keywords: ["OpenAI"],
      },
      {
        id: "gpt-6-astra",
        name: "GPT-6 Astra",
        description: "model.desc.capable",
        keywords: ["OpenAI"],
        efforts: true,
      },
    ],
  },
  {
    heading: "Anthropic",
    models: [
      {
        id: "claude-fable-5-1",
        name: "Claude Fable 5.1",
        keywords: ["Anthropic"],
      },
      {
        id: "claude-opus-5-5",
        name: "Claude Opus 5.5",
        keywords: ["Anthropic"],
        disabled: true,
      },
    ],
  },
  {
    heading: "Google",
    models: [
      {
        id: "gemini-3.8-flash",
        name: "Gemini 3.8 Flash",
        keywords: ["Google"],
      },
    ],
  },
];

/** Composer model picker: searchable, grouped by provider, ghost trigger. */
export function ComposerModelSelector() {
  const { t } = useTranslation();
  const providers = useMemo(
    () =>
      PROVIDERS.map((provider) => ({
        ...provider,
        models: provider.models.map((model) => ({
          ...model,
          description: model.description ? t(model.description) : undefined,
          efforts:
            model.efforts === true
              ? (["low", "medium", "high"] as const).map((id) => ({
                  id,
                  name: t(`model.effort.${id}`),
                }))
              : model.efforts,
        })),
      })),
    [t],
  );
  return (
    <ModelSelectorRoot
      models={providers.flatMap((provider) => provider.models)}
      defaultValue="gpt-6-luna"
      defaultEffort="medium"
    >
      <ModelContextRegistration />
      <ModelSelectorTrigger variant="ghost" size="sm" />
      <ModelSelectorContent searchable>
        <ModelSelectorSearch />
        <ModelSelectorList>
          <ModelSelectorEmpty />
          {providers.map((provider) => (
            <ModelSelectorGroup
              key={provider.heading}
              heading={provider.heading}
            >
              {provider.models.map((model) => (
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
    const config = {
      config: {
        modelName: value,
        ...(effort !== undefined ? { reasoningEffort: effort } : undefined),
      },
    };
    return aui.modelContext.register({
      getModelContext: () => config,
    });
  }, [aui, value, effort]);

  return null;
}
