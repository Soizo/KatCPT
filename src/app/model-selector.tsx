import {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { CheckIcon } from "lucide-react";
import type { TFunction } from "i18next";
import { useAui, useAuiState } from "@assistant-ui/react";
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
import {
  ModelSelectorValue,
  useModelSelectorContext,
  type ModelSelectorRootProps,
} from "@/components/assistant-ui/elements/model-selector";
import { CommandItem } from "@/components/ui/command";
import { readCatalog, subscribeCatalog, type Catalog } from "./model-catalog";
import { setCurrentModel } from "./model-capabilities";
import { currentChatAgent } from "./chat-agents";
import {
  readAgents,
  readProviders,
  readSessionMeta,
  subscribeUserData,
  writeSessionMeta,
  type ModelSelection,
  type Provider,
} from "./user-data";

export type ModelGroup = { heading: string; models: ModelOption[] };

/** Every enabled model of every enabled provider. Option ids are
 * `providerId/modelId` so the same model id on two providers stays distinct;
 * effort levels come from the catalog's capability data. */
export const buildModelGroups = (
  providers: Provider[],
  catalog: Catalog,
  t: TFunction,
): ModelGroup[] =>
  providers
    .filter((p) => p.enabled)
    .map((p) => {
      const known = catalog.providers.find((c) => c.id === p.id);
      return {
        heading: p.name,
        models: p.models
          .filter((m) => m.enabled)
          .map((m) => {
            const info = known?.models.find((x) => x.id === m.id);
            // No reasoning is the Thinking toggle's off state, not a radio
            // level. Some catalogs omit it even when the provider can disable
            // thinking, so keep it in the model's levels for state resolution
            // and the trigger label; the effort row filters it out.
            const levels = info?.efforts?.length
              ? [
                  ...(info.efforts.includes("none") ? [] : ["none"]),
                  ...info.efforts,
                ]
              : undefined;
            return {
              id: `${p.id}/${m.id}`,
              name: info?.name ?? m.id,
              keywords: [p.name],
              efforts: levels?.map((id) => ({
                id,
                name: t(`model.effort.${id}`, { defaultValue: id }),
              })),
            } as ModelOption;
          }),
      };
    })
    .filter((g) => g.models.length > 0);

function ModelClearOption({
  label,
  onClear,
}: {
  label: string;
  onClear: () => void;
}) {
  const { value, setOpen } = useModelSelectorContext();
  return (
    <ModelSelectorGroup>
      <CommandItem
        data-slot="model-selector-last-used"
        value={label}
        onSelect={() => {
          onClear();
          setOpen(false);
        }}
        className="relative items-start gap-2 rounded-2xl py-2 ps-3 pe-9 [&_svg:not([class*='size-'])]:size-3.5"
      >
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-medium">{label}</span>
        </span>
        {!value && (
          <span className="absolute end-3 top-2.5 flex size-4 items-center justify-center">
            <CheckIcon className="size-4" />
          </span>
        )}
      </CommandItem>
    </ModelSelectorGroup>
  );
}

/** The stock picker panel, controlled or uncontrolled. Children ride inside
 * the root so context consumers work in both hosts (composer, preferences).
 * `allowDeselect` lets a second click on the selected model clear the choice;
 * when `placeholder` is also set (Agent Edit's Last Used), an explicit clear
 * row with that label sits at the top of the list. */
export function ModelPicker({
  groups,
  children,
  allowDeselect,
  placeholder,
  value,
  onValueChange,
  ...stateProps
}: {
  groups: ModelGroup[];
  children?: ReactNode;
  allowDeselect?: boolean;
  /** Trigger label shown when no model is selected. */
  placeholder?: string;
} & Omit<ModelSelectorRootProps, "models" | "children">) {
  const { t } = useTranslation();
  const models = groups.flatMap((g) => g.models);
  return (
    <ModelSelectorRoot
      models={models}
      value={value}
      onValueChange={(next) => {
        if (allowDeselect && next === value) onValueChange?.("");
        else onValueChange?.(next);
      }}
      {...stateProps}
    >
      {children}
      <ModelSelectorTrigger variant="ghost" size="sm">
        <ModelSelectorValue placeholder={placeholder} />
      </ModelSelectorTrigger>
      <ModelSelectorContent searchable>
        <ModelSelectorSearch />
        <ModelSelectorList>
          {allowDeselect && placeholder ? (
            <ModelClearOption
              label={placeholder}
              onClear={() => onValueChange?.("")}
            />
          ) : null}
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

/** Composer picker: each session reopens on the model it last used, falling
 * back to the agent's default for new sessions. Remounts per session so the
 * stored choice loads; picks persist once the session has materialized. */
export function ComposerModelSelector() {
  const threadId = useAuiState((s) => s.threadListItem?.id);
  return <SessionModelPicker key={threadId ?? "new"} threadId={threadId} />;
}

function SessionModelPicker({ threadId }: { threadId?: string }) {
  const { t } = useTranslation();
  const providers = useSyncExternalStore(subscribeUserData, readProviders);
  const catalog = useSyncExternalStore(subscribeCatalog, readCatalog);
  const groups = useMemo(
    () => buildModelGroups(providers, catalog, t),
    [providers, catalog, t],
  );
  const models = useMemo(() => groups.flatMap((g) => g.models), [groups]);
  const [selection, setSelection] = useState<ModelSelection>(() => {
    const meta = threadId ? readSessionMeta(threadId) : undefined;
    const state = readAgents();
    const agentId = meta?.agentId ?? currentChatAgent() ?? state.activeAgentId;
    const agent = state.agents.find((a) => a.id === agentId);
    // A new session opens on the agent's default; with no default, on the model
    // the agent last ran; only then on the first available model.
    const initial = meta?.model ?? agent?.defaultModel ?? agent?.lastModel;
    if (initial && models.some((m) => m.id === initial.value)) return initial;
    return { value: models[0]?.id ?? "" };
  });

  // A provider or model may disappear under the stored choice.
  useEffect(() => {
    if (!models.some((m) => m.id === selection.value))
      setSelection({ value: models[0]?.id ?? "" });
  }, [models, selection.value]);

  const choose = (next: ModelSelection) => {
    setSelection(next);
    const meta = threadId ? readSessionMeta(threadId) : undefined;
    if (meta) void writeSessionMeta({ ...meta, model: next });
  };

  return (
    <ModelPicker
      groups={groups}
      value={selection.value}
      effort={selection.effort ?? ""}
      onValueChange={(value) => choose({ ...selection, value })}
      onEffortChange={(effort) =>
        choose(effort ? { ...selection, effort } : { value: selection.value })
      }
    >
      <ModelContextRegistration />
    </ModelPicker>
  );
}

/** Registers the selection with assistant-ui's ModelContext system, so the
 * adapter receives it as `context.config` on every run. Effort rides only
 * for models that actually offer effort levels. */
function ModelContextRegistration() {
  const { value, effort, efforts } = useModelSelectorContext();
  const aui = useAui();

  useEffect(() => {
    if (value === undefined) return;
    // Model ids may contain slashes (OpenRouter); provider ids never do.
    const slash = value.indexOf("/");
    const providerId = value.slice(0, slash);
    const modelId = value.slice(slash + 1);
    // The attachment adapter reads this outside React; the context below
    // carries the same pick to the run adapter.
    setCurrentModel(providerId, modelId);
    const config = {
      config: {
        providerId,
        modelId,
        modelName: modelId,
        ...(efforts?.length && effort !== undefined
          ? { reasoningEffort: effort }
          : undefined),
      },
    };
    return aui.modelContext.register({
      getModelContext: () => config,
    });
  }, [aui, value, effort, efforts]);

  return null;
}
