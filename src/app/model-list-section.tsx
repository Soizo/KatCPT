/** Preferences → Models: lists configured providers and the add-provider
 * flow; a row action opens Model Edit for that provider. */

import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Pencil, Trash2 } from "lucide-react";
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
  Item,
  ItemActions,
  ItemContent,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Switch } from "@/components/ui/switch";
import { paper } from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import {
  loadCatalog,
  readCatalog,
  refreshCatalog,
  subscribeCatalog,
  type CatalogProvider,
} from "./model-catalog";
import { PreferencesSection, rowActionReveal } from "./preferences-section";
import { ProviderIcon } from "./provider-icon";
import {
  providerKeyRef,
  readProviders,
  removeProviderKey,
  subscribeUserData,
  writeProviders,
  type Provider,
} from "./user-data";

export function ModelsSection({
  onEdit,
}: {
  onEdit?: (providerId: string) => void;
}) {
  const { t } = useTranslation();
  const allProviders = useSyncExternalStore(subscribeUserData, readProviders);
  // The demo is read-only and lives only in memory while dev mode is on.
  const providers = allProviders.filter((p) => p.format !== "demo");
  const catalog = useSyncExternalStore(subscribeCatalog, readCatalog);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Provider | null>(null);

  // Opening Models refreshes only a missing or day-old catalog; ordinary
  // startup only restores the cached file in window-effects.ts.
  useEffect(() => {
    let active = true;
    void loadCatalog()
      .then(() => {
        if (!active) return;
        const { fetchedAt } = readCatalog();
        const stale = Date.now() - fetchedAt > 24 * 60 * 60 * 1000;
        if (fetchedAt === 0 || stale) void refreshCatalog().catch(() => {});
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const update = (id: string, patch: Partial<Provider>) =>
    writeProviders(
      providers.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    );

  const remove = async (provider: Provider) => {
    setKeyError(null);
    writeProviders(providers.filter((p) => p.id !== provider.id));
    if (provider.keyRef) {
      try {
        await removeProviderKey(provider.keyRef);
      } catch {
        setKeyError(t("models.keyRemoveFailed"));
      }
    }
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
    onEdit?.(entry.id);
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
    onEdit?.(id);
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
      <PreferencesSection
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
          <div className="flex flex-col gap-3" data-slot="aui_models-add-panel">
            <div className={cn(paper, "overflow-hidden rounded-3xl p-1")}>
              <Command className="rounded-none bg-transparent p-0">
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
            </div>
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
                  <ProviderIcon id={provider.id} className="size-8" />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>{provider.name}</ItemTitle>
                </ItemContent>
                <ItemActions>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("models.editProvider")}
                    className={rowActionReveal}
                    onClick={() => onEdit?.(provider.id)}
                    data-slot="aui_models-edit"
                  >
                    <Pencil />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("models.delete")}
                    className={cn(rowActionReveal, "hover:text-destructive")}
                    onClick={() => setRemoving(provider)}
                    data-slot="aui_models-remove"
                  >
                    <Trash2 />
                  </Button>
                  <Switch
                    checked={provider.enabled}
                    onCheckedChange={(value) =>
                      update(provider.id, { enabled: value })
                    }
                    aria-label={t("models.enabled")}
                    data-slot="aui_models-enabled"
                  />
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        )}
        {keyError && <p className="text-destructive text-sm">{keyError}</p>}
      </PreferencesSection>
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
