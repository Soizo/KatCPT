/** Preferences → Models: configured providers as rows, an add-provider
 * flow searching the catalog, and a per-provider editor. Keys are
 * write-only here — the field shows whether one is stored, never its value.
 * Sections keep each view to one screen; the model list scrolls in its card. */

import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Trash2 } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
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
import { SettingsCard, SettingsRow, SettingsSection } from "./settings-section";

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

export function ModelsSection() {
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

  const editing = providers.find((p) => p.id === editingId);
  if (editing)
    return (
      <ProviderEditor provider={editing} onBack={() => setEditingId(null)} />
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
    <div className="flex flex-col gap-3" data-slot="aui_models-section">
      <SettingsSection
        title={t("preferences.section.providers")}
        action={
          <Button
            variant="ghost"
            size="xs"
            onClick={() => setAdding((open) => !open)}
            data-slot="aui_models-add"
          >
            {t("models.add")}
          </Button>
        }
      >
        {adding && (
          <div className="flex flex-col gap-2" data-slot="aui_models-add-panel">
            <Command className="rounded-2xl border">
              <CommandInput placeholder={t("models.searchProviders")} />
              <CommandList className="max-h-56">
                <CommandEmpty>{t("models.noProviders")}</CommandEmpty>
                <CommandGroup>
                  <CommandItem onSelect={addCustom}>
                    {t("models.custom")}
                  </CommandItem>
                  {catalog.providers
                    .filter((c) => !providers.some((p) => p.id === c.id))
                    .map((entry) => (
                      <CommandItem
                        key={entry.id}
                        onSelect={() => addFromCatalog(entry)}
                      >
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
              {error && <p className="text-destructive text-xs">{error}</p>}
            </div>
          </div>
        )}
        {providers.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("models.empty")}</p>
        ) : (
          <SettingsCard>
            {providers.map((provider) => (
              <Item
                key={provider.id}
                variant="default"
                size="sm"
                className="min-h-[56px] py-2"
                data-slot="aui_models-provider"
              >
                <ItemContent>
                  <ItemTitle>{provider.name}</ItemTitle>
                  <ItemDescription className={cn(mono, "text-xs")}>
                    {provider.baseUrl ?? FORMAT_NAMES[provider.format]}
                  </ItemDescription>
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
          </SettingsCard>
        )}
      </SettingsSection>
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
}: {
  provider: Provider;
  onBack: () => void;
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
    <div className="flex flex-col gap-3" data-slot="aui_models-editor">
      <div className="flex items-center gap-2">
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onBack}
          aria-label={t("models.back")}
          className="text-muted-foreground"
        >
          <ArrowLeft />
        </Button>
        <span className="text-sm font-medium">{provider.name}</span>
      </div>
      {error && <p className="text-destructive text-xs">{error}</p>}

      <SettingsSection title={t("preferences.section.connection")}>
        <SettingsCard>
          <SettingsRow label={t("models.name")}>
            <Input
              value={provider.name}
              onChange={(e) => update({ name: e.target.value })}
              className="h-8 w-full max-w-sm"
              data-slot="aui_models-name"
            />
          </SettingsRow>
          <SettingsRow label={t("models.enabled")}>
            <Switch
              checked={provider.enabled}
              onCheckedChange={(value) => update({ enabled: value })}
              aria-label={t("models.enabled")}
            />
          </SettingsRow>
          <SettingsRow label={t("models.format")}>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="sm"
                    data-slot="aui_models-format-trigger"
                  />
                }
              >
                {FORMAT_NAMES[provider.format]}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuRadioGroup
                  value={provider.format}
                  onValueChange={(value) =>
                    update({ format: value as ProviderFormat })
                  }
                >
                  {/* Demo is not a dialect a user provider can pick. */}
                  {PROVIDER_FORMATS.filter((format) => format !== "demo").map(
                    (format) => (
                      <DropdownMenuRadioItem
                        key={format}
                        value={format}
                        closeOnClick
                      >
                        {FORMAT_NAMES[format]}
                      </DropdownMenuRadioItem>
                    ),
                  )}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </SettingsRow>
          <SettingsRow label={t("models.baseUrl")}>
            <Input
              value={provider.baseUrl ?? ""}
              placeholder={known?.baseUrl}
              onChange={(e) =>
                update(
                  e.target.value
                    ? { baseUrl: e.target.value }
                    : { baseUrl: undefined },
                )
              }
              className="h-8 min-w-0 flex-1"
              data-slot="aui_models-base-url"
            />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("preferences.section.credentials")}>
        <SettingsCard>
          <SettingsRow
            label={t("models.key")}
            description={
              hasKey ? t("models.keyStored") : t("models.keyMissing")
            }
          >
            <Input
              type="password"
              value={keyInput}
              placeholder={t("models.keyPlaceholder")}
              onChange={(e) => setKeyInput(e.target.value)}
              className="h-8 min-w-0 flex-1"
              data-slot="aui_models-key"
            />
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void saveKey()}
              disabled={!keyInput.trim()}
              data-slot="aui_models-save-key"
            >
              {t("models.saveKey")}
            </Button>
            {hasKey && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void removeKey()}
                data-slot="aui_models-remove-key"
              >
                {t("models.removeKey")}
              </Button>
            )}
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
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
          ) : null
        }
      >
        <div className="flex gap-2">
          <Input
            value={modelInput}
            placeholder={t("models.addModel")}
            onChange={(e) => setModelInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") addModel();
            }}
            className={cn(mono, "h-8 text-xs")}
            data-slot="aui_models-add-model"
          />
          <Button
            variant="ghost"
            size="sm"
            onClick={addModel}
            disabled={!modelInput.trim()}
          >
            {t("models.addModelButton")}
          </Button>
        </div>
        {provider.models.length === 0 ? (
          <p className="text-muted-foreground text-xs">
            {t("models.emptyModels")}
          </p>
        ) : (
          <SettingsCard className="max-h-48 overflow-y-auto">
            {provider.models.map((model) => (
              <Item
                key={model.id}
                variant="default"
                size="sm"
                className="min-h-[48px] py-2"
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
          </SettingsCard>
        )}
      </SettingsSection>
    </div>
  );
}
