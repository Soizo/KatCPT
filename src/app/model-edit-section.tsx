/** Preferences → Model Edit: one provider's connection, key and model list.
 * Form rows use Field; keys show only a masked hint and ride an InputGroup
 * beside their actions. */

import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item";
import { Switch } from "@/components/ui/switch";
import { mono } from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import { ChoicePicker } from "./choice-picker";
import { isImeComposing } from "./ime";
import { useFieldHistory } from "./field-history";
import {
  fetchProviderModels,
  readCatalog,
  subscribeCatalog,
} from "./model-catalog";
import { PreferencesSection, rowActionReveal } from "./preferences-section";
import { GiftCredentialMenu } from "./gift-credential-menu";
import {
  currentProfileId,
  getProviderKey,
  PROVIDER_FORMATS,
  providerKeyHint,
  readProviders,
  removeProviderKey,
  setProviderKey,
  subscribeUserData,
  writeProviders,
  type Provider,
  type ProviderFormat,
} from "./user-data";

/** Fixed product names stay literal, per the copy rule. */
const FORMAT_NAMES: Record<ProviderFormat, string> = {
  openai: "OpenAI",
  "openai-compatible": "OpenAI-compatible",
  anthropic: "Anthropic",
  google: "Google",
  azure: "Azure OpenAI",
  bedrock: "Amazon Bedrock",
  demo: "Demo",
};

const FORMATS = PROVIDER_FORMATS.filter((format) => format !== "demo");

/** Preferences → Model Edit: edit one provider's connection, key and model
 * list, opened from that provider's row. */
export function ModelEditSection({
  selectedId,
  onSelect,
}: {
  selectedId: string | null;
  onSelect: (providerId: string) => void;
}) {
  const { t } = useTranslation();
  const allProviders = useSyncExternalStore(subscribeUserData, readProviders);
  const providers = allProviders.filter((p) => p.format !== "demo");
  const selected =
    providers.find((provider) => provider.id === selectedId) ?? providers[0];

  useEffect(() => {
    if (selected && selected.id !== selectedId) onSelect(selected.id);
  }, [onSelect, selected, selectedId]);

  if (!selected)
    return <p className="text-muted-foreground text-sm">{t("models.empty")}</p>;

  return (
    <div className="flex flex-col gap-5" data-slot="aui_model-edit-section">
      <ProviderEditor provider={selected} />
    </div>
  );
}

/** One provider's settings. */
function ProviderEditor({ provider }: { provider: Provider }) {
  const { t } = useTranslation();
  const catalog = useSyncExternalStore(subscribeCatalog, readCatalog);
  const known = catalog.providers.find((c) => c.id === provider.id);
  const [keyInput, setKeyInput] = useState("");
  const [keyHint, setKeyHint] = useState<string | null>(null);
  const [modelInput, setModelInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmKeyRemoval, setConfirmKeyRemoval] = useState(false);
  const [removingModel, setRemovingModel] = useState<string | null>(null);
  const hasKey = keyHint !== null;

  // A different provider is a different credential: drop the typed key, the
  // model draft and the old hint before loading the new key's masked hint.
  useEffect(() => {
    let active = true;
    setKeyInput("");
    setModelInput("");
    setError(null);
    setKeyHint(null);
    if (!provider.keyRef) return;
    void providerKeyHint(provider.keyRef)
      .then((hint) => {
        if (active) setKeyHint(hint);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [provider.keyRef]);

  // Read the live store so a write never lands on a stale prop.
  const update = (patch: Partial<Provider>) =>
    writeProviders(
      readProviders().map((p) =>
        p.id === provider.id ? { ...p, ...patch } : p,
      ),
    );

  const nameHistory = useFieldHistory(
    `provider:${provider.id}:name`,
    provider.name,
    (v) => update({ name: v }),
  );
  const baseUrlHistory = useFieldHistory(
    `provider:${provider.id}:baseUrl`,
    provider.baseUrl ?? "",
    (v) => update(v ? { baseUrl: v } : { baseUrl: undefined }),
  );
  const keyHistory = useFieldHistory(
    `provider:${provider.id}:key`,
    keyInput,
    setKeyInput,
  );
  const modelHistory = useFieldHistory(
    `provider:${provider.id}:addModel`,
    modelInput,
    setModelInput,
  );

  const saveKey = async () => {
    const secret = keyInput.trim();
    if (!secret || !provider.keyRef) return;
    try {
      await setProviderKey(provider.keyRef, secret);
      setKeyInput("");
      setKeyHint(await providerKeyHint(provider.keyRef).catch(() => null));
      setError(null);
    } catch {
      setError(t("models.keyFailed"));
    }
  };

  const removeKey = async () => {
    if (!provider.keyRef) return;
    try {
      await removeProviderKey(provider.keyRef);
      setKeyHint(null);
      setError(null);
    } catch {
      setError(t("models.keyFailed"));
    }
  };

  const fetchModels = async () => {
    setError(null);
    if (!provider.keyRef || !hasKey) {
      setError(t("models.needKey"));
      return;
    }
    setBusy(true);
    try {
      const key = await getProviderKey(provider.keyRef);
      if (!key) {
        setError(t("models.needKey"));
        return;
      }
      const ids = await fetchProviderModels(provider, key);
      const existing = new Set(provider.models.map((m) => m.id));
      const added = ids
        .filter((id) => !existing.has(id))
        .map((id) => ({ id, enabled: false }));
      if (added.length > 0) update({ models: [...provider.models, ...added] });
    } catch {
      setError(t("models.fetchFailed"));
    } finally {
      setBusy(false);
    }
  };

  const addModel = () => {
    const id = modelInput.trim();
    if (!id || provider.models.some((m) => m.id === id)) return;
    update({ models: [...provider.models, { id, enabled: true }] });
    setModelInput("");
  };

  const canFetch = provider.format !== "azure" && provider.format !== "bedrock";

  return (
    <div className="flex flex-col gap-5" data-slot="aui_models-editor">
      <FieldSet className="gap-3">
        <FieldLegend>{t("preferences.section.connection")}</FieldLegend>
        <FieldGroup className="gap-3">
          <Field orientation="horizontal">
            <FieldLabel htmlFor="aui-models-name">
              {t("models.name")}
            </FieldLabel>
            <Input
              id="aui-models-name"
              value={provider.name}
              {...nameHistory}
              className="w-full max-w-sm"
              data-slot="aui_models-name"
            />
          </Field>
          <Field orientation="horizontal" className="justify-between">
            <FieldLabel htmlFor="aui-models-enabled">
              {t("models.enabled")}
            </FieldLabel>
            <Switch
              id="aui-models-enabled"
              checked={provider.enabled}
              onCheckedChange={(value) => update({ enabled: value })}
            />
          </Field>
          <Field orientation="horizontal">
            <FieldLabel htmlFor="aui-models-format">
              {t("models.format")}
            </FieldLabel>
            <ChoicePicker
              id="aui-models-format"
              value={provider.format}
              items={FORMATS.map((format) => ({
                value: format,
                label: FORMAT_NAMES[format],
              }))}
              onValueChange={(value) =>
                update({ format: value as ProviderFormat })
              }
            />
          </Field>
          <Field orientation="horizontal">
            <FieldLabel htmlFor="aui-models-base-url">
              {t("models.baseUrl")}
            </FieldLabel>
            <Input
              id="aui-models-base-url"
              value={provider.baseUrl ?? ""}
              {...baseUrlHistory}
              placeholder={known?.baseUrl}
              className="w-full max-w-md"
              data-slot="aui_models-base-url"
            />
          </Field>
        </FieldGroup>
      </FieldSet>

      <FieldSet className="gap-3">
        <FieldLegend>{t("preferences.section.credentials")}</FieldLegend>
        <FieldGroup className="gap-3">
          <Field orientation="horizontal">
            <FieldLabel htmlFor="aui-models-key">{t("models.key")}</FieldLabel>
            <InputGroup className="w-full max-w-md">
              <InputGroupInput
                id="aui-models-key"
                type="password"
                value={keyInput}
                {...keyHistory}
                placeholder={keyHint ?? t("models.keyPlaceholder")}
                data-slot="aui_models-key"
              />
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  size="sm"
                  onClick={() => void saveKey()}
                  disabled={!keyInput.trim()}
                  data-slot="aui_models-save-key"
                >
                  {t("models.saveKey")}
                </InputGroupButton>
                {hasKey && (
                  <InputGroupButton
                    size="sm"
                    className="hover:text-destructive"
                    onClick={() => setConfirmKeyRemoval(true)}
                    data-slot="aui_models-remove-key"
                  >
                    {t("models.removeKey")}
                  </InputGroupButton>
                )}
                <GiftCredentialMenu
                  source={{
                    kind: "provider",
                    sourceProfileId: currentProfileId(),
                    providerId: provider.id,
                  }}
                  refreshKey={keyHint}
                  dataSlot="aui_models-gift-key"
                  inInputGroup
                  onError={setError}
                />
              </InputGroupAddon>
            </InputGroup>
            {error && <p className="text-destructive text-sm">{error}</p>}
          </Field>
        </FieldGroup>
      </FieldSet>

      <PreferencesSection
        title={t("preferences.section.models")}
        action={
          canFetch ? (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => void fetchModels()}
              disabled={busy}
              data-slot="aui_models-fetch"
            >
              {t("models.fetch")}
            </Button>
          ) : undefined
        }
      >
        <InputGroup className="max-w-sm">
          <InputGroupInput
            value={modelInput}
            {...modelHistory}
            aria-label={t("models.addModel")}
            placeholder={t("models.addModel")}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !isImeComposing(e)) addModel();
              modelHistory.onKeyDown(e);
            }}
            className={cn(mono, "text-xs")}
            data-slot="aui_models-add-model"
          />
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              size="sm"
              onClick={addModel}
              disabled={!modelInput.trim()}
            >
              {t("models.addModelButton")}
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
        {provider.models.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {t("models.emptyModels")}
          </p>
        ) : (
          <ItemGroup>
            {provider.models.map((model) => (
              <Item
                key={model.id}
                variant="outline"
                size="sm"
                data-slot="aui_models-model"
              >
                <ItemContent>
                  <ItemTitle>
                    {known?.models.find((m) => m.id === model.id)?.name ??
                      model.id}
                  </ItemTitle>
                </ItemContent>
                <ItemActions>
                  <Switch
                    checked={model.enabled}
                    onCheckedChange={(value) =>
                      update({
                        models: provider.models.map((m) =>
                          m.id === model.id ? { ...m, enabled: value } : m,
                        ),
                      })
                    }
                    aria-label={model.id}
                    data-slot="aui_models-model-enabled"
                  />
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("models.delete")}
                    className={cn(rowActionReveal, "hover:text-destructive")}
                    onClick={() => setRemovingModel(model.id)}
                    data-slot="aui_models-model-remove"
                  >
                    <Trash2 />
                  </Button>
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        )}
      </PreferencesSection>
      <AlertDialog
        open={confirmKeyRemoval}
        onOpenChange={(open) => {
          if (!open) setConfirmKeyRemoval(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("models.removeKeyTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("models.removeKeyDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("action.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setConfirmKeyRemoval(false);
                void removeKey();
              }}
            >
              {t("models.removeKey")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={removingModel !== null}
        onOpenChange={(open) => {
          if (!open) setRemovingModel(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("models.removeModelTitle", { id: removingModel ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("models.removeModelDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("action.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (removingModel)
                  update({
                    models: provider.models.filter(
                      (m) => m.id !== removingModel,
                    ),
                  });
                setRemovingModel(null);
              }}
            >
              {t("action.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
