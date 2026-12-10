/** Preferences → Search: the web search and page-reading source. The provider
 * is a profile choice; its key lives in the OS keychain and only a masked hint
 * is shown. Custom sources point at the user's own SearXNG instance, HTTP API
 * or MCP server. The keyless Exa default needs no key. */

import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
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
import { mono } from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import { ChoicePicker } from "./choice-picker";
import {
  providerKeyHint,
  readPrefs,
  removeProviderKey,
  SEARCH_PROVIDERS,
  searchKeyRef,
  setProviderKey,
  subscribeUserData,
  writePrefs,
  type SearchPrefs,
  type SearchProviderId,
} from "./user-data";

/** Sources that take an API key; Exa's is optional (keyless by default). */
const KEYED: readonly SearchProviderId[] = [
  "exa",
  "firecrawl",
  "tavily",
  "http",
];

export function SearchSection() {
  const { t } = useTranslation();
  const prefs = useSyncExternalStore(subscribeUserData, readPrefs);
  const search = prefs.search;
  const provider = search.provider;
  const keyed = KEYED.includes(provider);
  const reference = keyed ? searchKeyRef(provider) : null;

  const [keyInput, setKeyInput] = useState("");
  const [keyHint, setKeyHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  // The nested custom blocks are drafted locally so a field mapping survives
  // while its URL is still empty; the store keeps them once the URL is set.
  const [http, setHttp] = useState<SearchPrefs["http"]>(search.http);
  const [mcp, setMcp] = useState<SearchPrefs["mcp"]>(search.mcp);

  // A different provider is a different credential: drop the typed key and
  // the old hint before loading the new key's masked hint.
  useEffect(() => {
    let active = true;
    setKeyInput("");
    setError(null);
    setKeyHint(null);
    if (!reference) return;
    void providerKeyHint(reference)
      .then((hint) => {
        if (active) setKeyHint(hint);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [reference]);

  // Read the live store so a write never lands on a stale prop.
  const update = (patch: Partial<SearchPrefs>) => {
    const current = readPrefs();
    writePrefs({ ...current, search: { ...current.search, ...patch } });
  };

  // Re-seed the custom drafts on the source-change event, not every keystroke.
  const selectProvider = (value: string) => {
    update({ provider: value as SearchProviderId });
    const next = readPrefs().search;
    setHttp(next.http);
    setMcp(next.mcp);
  };

  const updateHttp = (patch: Partial<NonNullable<SearchPrefs["http"]>>) => {
    const next = { url: "", ...http, ...patch };
    setHttp(next);
    update({ http: next });
  };

  const updateMcp = (patch: Partial<NonNullable<SearchPrefs["mcp"]>>) => {
    const next = { url: "", ...mcp, ...patch };
    setMcp(next);
    update({ mcp: next });
  };

  const saveKey = async () => {
    const secret = keyInput.trim();
    if (!secret || !reference) return;
    try {
      await setProviderKey(reference, secret);
      setKeyInput("");
      setKeyHint(await providerKeyHint(reference).catch(() => null));
      setError(null);
    } catch {
      setError(t("search.keyFailed"));
    }
  };

  const removeKey = async () => {
    if (!reference) return;
    try {
      await removeProviderKey(reference);
      setKeyHint(null);
      setError(null);
    } catch {
      setError(t("search.keyFailed"));
    }
  };

  return (
    <div className="flex flex-col gap-5" data-slot="aui_search-section">
      <FieldSet className="gap-3">
        <FieldLegend>{t("search.section")}</FieldLegend>
        <FieldGroup className="gap-3">
          <Field orientation="horizontal">
            <FieldLabel htmlFor="aui-search-provider">
              {t("search.provider")}
            </FieldLabel>
            <ChoicePicker
              id="aui-search-provider"
              value={provider}
              items={SEARCH_PROVIDERS.map((id) => ({
                value: id,
                label: t(`search.provider.${id}`),
              }))}
              onValueChange={selectProvider}
              dataSlot="aui_search-provider"
            />
          </Field>

          {provider === "searxng" && (
            <Field orientation="horizontal">
              <FieldLabel htmlFor="aui-search-searxng-url">
                {t("search.instanceUrl")}
              </FieldLabel>
              <Input
                id="aui-search-searxng-url"
                value={search.searxngUrl ?? ""}
                placeholder={t("search.instanceUrlPlaceholder")}
                onChange={(e) =>
                  update({ searxngUrl: e.target.value || undefined })
                }
                className="w-full max-w-md"
                spellCheck={false}
                data-slot="aui_search-searxng-url"
              />
            </Field>
          )}

          {provider === "http" && (
            <>
              <Field orientation="horizontal">
                <FieldLabel htmlFor="aui-search-http-url">
                  {t("search.endpointUrl")}
                </FieldLabel>
                <Input
                  id="aui-search-http-url"
                  value={http?.url ?? ""}
                  placeholder={t("search.endpointUrlPlaceholder")}
                  onChange={(e) => updateHttp({ url: e.target.value })}
                  className="w-full max-w-md"
                  spellCheck={false}
                  data-slot="aui_search-http-url"
                />
              </Field>
              <Field orientation="horizontal">
                <FieldLabel htmlFor="aui-search-http-results">
                  {t("search.resultsPath")}
                </FieldLabel>
                <Input
                  id="aui-search-http-results"
                  value={http?.resultsPath ?? ""}
                  placeholder={t("search.resultsPathPlaceholder")}
                  onChange={(e) => updateHttp({ resultsPath: e.target.value })}
                  className={cn(mono, "w-full max-w-md text-xs")}
                  spellCheck={false}
                  data-slot="aui_search-http-results"
                />
              </Field>
              <Field orientation="horizontal">
                <FieldLabel htmlFor="aui-search-http-title">
                  {t("search.titleField")}
                </FieldLabel>
                <Input
                  id="aui-search-http-title"
                  value={http?.titleField ?? ""}
                  placeholder={t("search.titleFieldPlaceholder")}
                  onChange={(e) => updateHttp({ titleField: e.target.value })}
                  className={cn(mono, "w-full max-w-md text-xs")}
                  spellCheck={false}
                  data-slot="aui_search-http-title"
                />
              </Field>
              <Field orientation="horizontal">
                <FieldLabel htmlFor="aui-search-http-url-field">
                  {t("search.urlField")}
                </FieldLabel>
                <Input
                  id="aui-search-http-url-field"
                  value={http?.urlField ?? ""}
                  placeholder={t("search.urlFieldPlaceholder")}
                  onChange={(e) => updateHttp({ urlField: e.target.value })}
                  className={cn(mono, "w-full max-w-md text-xs")}
                  spellCheck={false}
                  data-slot="aui_search-http-url-field"
                />
              </Field>
              <Field orientation="horizontal">
                <FieldLabel htmlFor="aui-search-http-content">
                  {t("search.contentField")}
                </FieldLabel>
                <Input
                  id="aui-search-http-content"
                  value={http?.contentField ?? ""}
                  placeholder={t("search.contentFieldPlaceholder")}
                  onChange={(e) => updateHttp({ contentField: e.target.value })}
                  className={cn(mono, "w-full max-w-md text-xs")}
                  spellCheck={false}
                  data-slot="aui_search-http-content"
                />
              </Field>
            </>
          )}

          {provider === "mcp" && (
            <>
              <Field orientation="horizontal">
                <FieldLabel htmlFor="aui-search-mcp-url">
                  {t("search.serverUrl")}
                </FieldLabel>
                <Input
                  id="aui-search-mcp-url"
                  value={mcp?.url ?? ""}
                  placeholder={t("search.serverUrlPlaceholder")}
                  onChange={(e) => updateMcp({ url: e.target.value })}
                  className="w-full max-w-md"
                  spellCheck={false}
                  data-slot="aui_search-mcp-url"
                />
              </Field>
              <Field orientation="horizontal">
                <FieldLabel htmlFor="aui-search-mcp-tool">
                  {t("search.tool")}
                </FieldLabel>
                <Input
                  id="aui-search-mcp-tool"
                  value={mcp?.tool ?? ""}
                  placeholder={t("search.toolPlaceholder")}
                  onChange={(e) => updateMcp({ tool: e.target.value })}
                  className={cn(mono, "w-full max-w-md text-xs")}
                  spellCheck={false}
                  data-slot="aui_search-mcp-tool"
                />
              </Field>
            </>
          )}
        </FieldGroup>
      </FieldSet>

      {keyed && (
        <FieldSet className="gap-3">
          <FieldLegend>{t("preferences.section.credentials")}</FieldLegend>
          <FieldGroup className="gap-3">
            <Field orientation="horizontal">
              <FieldLabel htmlFor="aui-search-key">
                {t("search.key")}
              </FieldLabel>
              <InputGroup className="w-full max-w-md">
                <InputGroupInput
                  id="aui-search-key"
                  type="password"
                  value={keyInput}
                  placeholder={keyHint ?? t("search.keyPlaceholder")}
                  onChange={(e) => setKeyInput(e.target.value)}
                  data-slot="aui_search-key"
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupButton
                    size="sm"
                    onClick={() => void saveKey()}
                    disabled={!keyInput.trim()}
                    data-slot="aui_search-save-key"
                  >
                    {t("search.saveKey")}
                  </InputGroupButton>
                  {keyHint !== null && (
                    <InputGroupButton
                      size="sm"
                      className="hover:text-destructive"
                      onClick={() => setConfirmRemove(true)}
                      data-slot="aui_search-remove-key"
                    >
                      {t("search.removeKey")}
                    </InputGroupButton>
                  )}
                </InputGroupAddon>
              </InputGroup>
              {error && <p className="text-destructive text-sm">{error}</p>}
            </Field>
          </FieldGroup>
        </FieldSet>
      )}

      <AlertDialog
        open={confirmRemove}
        onOpenChange={(open) => {
          if (!open) setConfirmRemove(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("search.removeKeyTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("search.removeKeyDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("action.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setConfirmRemove(false);
                void removeKey();
              }}
            >
              {t("search.removeKey")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
