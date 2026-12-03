/** Preferences → Models: configured providers as Item rows, an add-provider
 * flow searching the catalog, and a per-provider editor. Form rows use
 * Field; keys are write-only and ride an InputGroup beside their actions. */

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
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
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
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
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { mono } from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import {
  fetchProviderModels,
  loadCatalog,
  readCatalog,
  refreshCatalog,
  subscribeCatalog,
  type CatalogProvider,
} from "./model-catalog";
import { ProviderIcon } from "./provider-icon";
import {
  getProviderKey,
  hasProviderKey,
  PROVIDER_FORMATS,
  providerKeyRef,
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

export function ModelsSection({
  onPathChange,
}: {
  onPathChange?: (
    subpath: {
      label: string;
      onBack: () => void;
    } | null,
  ) => void;
}) {
  const { t } = useTranslation();
  const allProviders = useSyncExternalStore(subscribeUserData, readProviders);
  // The demo is read-only and lives only in memory while dev mode is on.
  const providers = allProviders.filter((p) => p.format !== "demo");
  const catalog = useSyncExternalStore(subscribeCatalog, readCatalog);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Provider | null>(null);

  useEffect(() => {
    void loadCatalog().catch(() => {});
  }, []);

  const closeEditor = useCallback(() => setEditingId(null), []);
  const editing = providers.find((p) => p.id === editingId);
  if (editing)
    return (
      <ProviderEditor
        provider={editing}
        onBack={closeEditor}
        onPathChange={onPathChange}
      />
    );

  const update = (id: string, patch: Partial<Provider>) =>
    writeProviders(
      providers.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    );

  const remove = async (provider: Provider) => {
    writeProviders(providers.filter((p) => p.id !== provider.id));
    if (provider.keyRef)
      await removeProviderKey(provider.keyRef).catch(() => {});
  };

  const addFromCatalog = (entry: CatalogProvider) => {
    writeProviders([
      ...providers,
      {
        id: entry.id,
        name: entry.name,
        format: entry.format,
        ...(entry.baseUrl ? { baseUrl: entry.baseUrl } : {}),
        keyRef: providerKeyRef(entry.id),
        enabled: true,
        models: entry.models.map((m) => ({ id: m.id, enabled: true })),
      },
    ]);
    setAdding(false);
    setEditingId(entry.id);
  };

  const addCustom = () => {
    let n = 1;
    while (providers.some((p) => p.id === `custom-${n}`)) n++;
    const id = `custom-${n}`;
    writeProviders([
      ...providers,
      {
        id,
        name: t("models.custom"),
        format: "openai-compatible",
        keyRef: providerKeyRef(id),
        enabled: true,
        models: [],
      },
    ]);
    setAdding(false);
    setEditingId(id);
  };

  const doRefresh = async () => {
    setError(null);
    try {
      await refreshCatalog();
    } catch {
      setError(t("models.catalogFailed"));
    }
  };

  return (
    <div className="flex flex-col gap-5" data-slot="aui_models-section">
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-medium">
            {t("preferences.section.providers")}
          </h2>
          <Button
            variant="ghost"
            size="xs"
            onClick={() => setAdding((open) => !open)}
            data-slot="aui_models-add"
          >
            {t("models.add")}
          </Button>
        </div>
        {adding && (
          <div className="flex flex-col gap-3" data-slot="aui_models-add-panel">
            <Command className="rounded-2xl border">
              <CommandInput
                aria-label={t("models.searchProviders")}
                placeholder={t("models.searchProviders")}
              />
              <CommandList className="max-h-56">
                <CommandEmpty>{t("models.noProviders")}</CommandEmpty>
                <CommandGroup>
                  <CommandItem onSelect={addCustom}>
                    <ProviderIcon
                      id="custom"
                      className="text-muted-foreground"
                    />
                    {t("models.custom")}
                  </CommandItem>
                  {catalog.providers
                    .filter((c) => !providers.some((p) => p.id === c.id))
                    .map((entry) => (
                      <CommandItem
                        key={entry.id}
                        onSelect={() => addFromCatalog(entry)}
                      >
                        <ProviderIcon
                          id={entry.id}
                          className="text-muted-foreground"
                        />
                        {entry.name}
                      </CommandItem>
                    ))}
                </CommandGroup>
              </CommandList>
            </Command>
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void doRefresh()}
                data-slot="aui_models-refresh-catalog"
              >
                {t("models.refreshCatalog")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setAdding(false)}
              >
                {t("action.close")}
              </Button>
              {error && <p className="text-destructive text-sm">{error}</p>}
            </div>
          </div>
        )}
        {providers.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("models.empty")}</p>
        ) : (
          <ItemGroup>
            {providers.map((provider) => (
              <Item
                key={provider.id}
                variant="outline"
                size="sm"
                data-slot="aui_models-provider"
              >
                <ItemMedia variant="icon" className="text-muted-foreground">
                  <ProviderIcon id={provider.id} />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>{provider.name}</ItemTitle>
                </ItemContent>
                <ItemActions>
                  <Switch
                    checked={provider.enabled}
                    onCheckedChange={(value) =>
                      update(provider.id, { enabled: value })
                    }
                    aria-label={t("models.enabled")}
                    data-slot="aui_models-enabled"
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setEditingId(provider.id)}
                    data-slot="aui_models-edit"
                  >
                    {t("models.edit")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("models.delete")}
                    className="hover:text-destructive"
                    onClick={() => setRemoving(provider)}
                    data-slot="aui_models-remove"
                  >
                    <Trash2 />
                  </Button>
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        )}
      </section>
      <AlertDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("models.removeTitle", { name: removing?.name ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("models.removeDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("action.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (removing) void remove(removing);
                setRemoving(null);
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

/** One provider's settings, swapped in over the list in place. */
function ProviderEditor({
  provider,
  onBack,
  onPathChange,
}: {
  provider: Provider;
  onBack: () => void;
  onPathChange?: (
    subpath: {
      label: string;
      onBack: () => void;
    } | null,
  ) => void;
}) {
  const { t } = useTranslation();
  const catalog = useSyncExternalStore(subscribeCatalog, readCatalog);
  const known = catalog.providers.find((c) => c.id === provider.id);
  const [keyInput, setKeyInput] = useState("");
  const [hasKey, setHasKey] = useState(false);
  const [modelInput, setModelInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!provider.keyRef) return;
    void hasProviderKey(provider.keyRef)
      .then(setHasKey)
      .catch(() => {});
  }, [provider.keyRef]);

  // The shared header owns the back control and the path while this editor
  // is mounted; the label follows a name edit without clearing in between.
  useEffect(() => {
    onPathChange?.({ label: provider.name || provider.id, onBack });
  }, [onBack, onPathChange, provider.name]);
  useEffect(() => () => onPathChange?.(null), [onPathChange]);

  // Read the live store so a write never lands on a stale prop.
  const update = (patch: Partial<Provider>) =>
    writeProviders(
      readProviders().map((p) =>
        p.id === provider.id ? { ...p, ...patch } : p,
      ),
    );

  const saveKey = async () => {
    const secret = keyInput.trim();
    if (!secret || !provider.keyRef) return;
    try {
      await setProviderKey(provider.keyRef, secret);
      setKeyInput("");
      setHasKey(true);
      setError(null);
    } catch {
      setError(t("models.keyFailed"));
    }
  };

  const removeKey = async () => {
    if (!provider.keyRef) return;
    try {
      await removeProviderKey(provider.keyRef);
      setHasKey(false);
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
      {error && <p className="text-destructive text-sm">{error}</p>}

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
              onChange={(e) => update({ name: e.target.value })}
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
            <Select
              value={provider.format}
              onValueChange={(value) =>
                update({ format: value as ProviderFormat })
              }
              items={FORMATS.map((format) => ({
                value: format,
                label: FORMAT_NAMES[format],
              }))}
            >
              <SelectTrigger id="aui-models-format" className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                {FORMATS.map((format) => (
                  <SelectItem key={format} value={format}>
                    {FORMAT_NAMES[format]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field orientation="horizontal">
            <FieldLabel htmlFor="aui-models-base-url">
              {t("models.baseUrl")}
            </FieldLabel>
            <Input
              id="aui-models-base-url"
              value={provider.baseUrl ?? ""}
              placeholder={known?.baseUrl}
              onChange={(e) =>
                update(
                  e.target.value
                    ? { baseUrl: e.target.value }
                    : { baseUrl: undefined },
                )
              }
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
                placeholder={t("models.keyPlaceholder")}
                onChange={(e) => setKeyInput(e.target.value)}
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
                    onClick={() => void removeKey()}
                    data-slot="aui_models-remove-key"
                  >
                    {t("models.removeKey")}
                  </InputGroupButton>
                )}
              </InputGroupAddon>
            </InputGroup>
          </Field>
        </FieldGroup>
      </FieldSet>

      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-medium">
            {t("preferences.section.models")}
          </h2>
          {canFetch && (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => void fetchModels()}
              disabled={busy}
              data-slot="aui_models-fetch"
            >
              {t("models.fetch")}
            </Button>
          )}
        </div>
        <InputGroup className="max-w-sm">
          <InputGroupInput
            value={modelInput}
            aria-label={t("models.addModel")}
            placeholder={t("models.addModel")}
            onChange={(e) => setModelInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") addModel();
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
                    className="hover:text-destructive"
                    onClick={() =>
                      update({
                        models: provider.models.filter(
                          (m) => m.id !== model.id,
                        ),
                      })
                    }
                    data-slot="aui_models-model-remove"
                  >
                    <Trash2 />
                  </Button>
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        )}
      </section>
    </div>
  );
}
