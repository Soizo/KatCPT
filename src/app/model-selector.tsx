import { useEffect } from "react";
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

/** Demo catalog, grouped by provider. Keywords let search match provider names. */
const PROVIDERS: { heading: string; models: ModelOption[] }[] = [
  {
    heading: "OpenAI",
    models: [
      {
        id: "gpt-6-luna",
        name: "GPT-6 Luna",
        description: "Fast and efficient",
        keywords: ["OpenAI"],
      },
      {
        id: "gpt-6-astra",
        name: "GPT-6 Astra",
        description: "Most capable",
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

const MODELS = PROVIDERS.flatMap((provider) => provider.models);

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

/** Composer model picker: searchable, grouped by provider, ghost trigger. */
export function ComposerModelSelector() {
  return (
    <ModelSelectorRoot
      models={MODELS}
      defaultValue="gpt-6-luna"
      defaultEffort="medium"
    >
      <ModelContextRegistration />
      <ModelSelectorTrigger variant="ghost" size="sm" />
      <ModelSelectorContent searchable>
        <ModelSelectorSearch />
        <ModelSelectorList>
          <ModelSelectorEmpty />
          {PROVIDERS.map((provider) => (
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
        <ModelSelectorEffort />
      </ModelSelectorContent>
    </ModelSelectorRoot>
  );
}
