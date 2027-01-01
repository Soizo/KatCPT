/** Preferences → Search Edit: one source instance's name, credential and
 * connection, opened from that source's row. Keys show only a masked hint
 * and ride an InputGroup beside their actions, like Model Edit. */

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
import { useFieldHistory } from "./field-history";
import { sourceLabel } from "./search-provider";
import { GiftCredentialMenu } from "./gift-credential-menu";
import {
  currentProfileId,
  providerKeyHint,
  readSearchSources,
  removeProviderKey,
  setProviderKey,
  subscribeUserData,
  writeSearchSources,
  type SearchSource,
} from "./user-data";

/** Sources that take an API key; Exa's is optional (keyless by default). */
const KEYED: readonly SearchSource["kind"][] = [
  "exa",
  "firecrawl",
  "tavily",
  "http",
];

export function SearchEditSection({
  selectedId,
  onSelect,
}: {
  selectedId: string | null;
  onSelect: (sourceId: string) => void;
}) {
  const { t } = useTranslation();
  const sources = useSyncExternalStore(subscribeUserData, readSearchSources);
  const selected = sources.find((s) => s.id === selectedId) ?? sources[0];

  useEffect(() => {
    if (selected && selected.id !== selectedId) onSelect(selected.id);
  }, [onSelect, selected, selectedId]);

  if (!selected)
    return <p className="text-muted-foreground text-sm">{t("search.empty")}</p>;

  return (
    <div className="flex flex-col gap-5" data-slot="aui_search-edit-section">
      <SourceEditor source={selected} />
    </div>
  );
}

/** One source instance's settings. */
function SourceEditor({ source }: { source: SearchSource }) {
  const { t } = useTranslation();
  const [keyInput, setKeyInput] = useState("");
  const [keyHint, setKeyHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmKeyRemoval, setConfirmKeyRemoval] = useState(false);
  const keyed = KEYED.includes(source.kind);

  // A different source is a different credential: drop the typed key and
  // the old hint before loading the new key's masked hint.
  useEffect(() => {
    let active = true;
    setKeyInput("");
    setError(null);
    setKeyHint(null);
    if (!source.keyRef) return;
    void providerKeyHint(source.keyRef)
      .then((hint) => {
        if (active) setKeyHint(hint);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [source.keyRef]);

  // Read the live store so a write never lands on a stale prop.
  const update = (patch: Partial<SearchSource>) =>
    writeSearchSources(
      readSearchSources().map((s) =>
        s.id === source.id ? { ...s, ...patch } : s,
      ),
    );

  const updateFields = (patch: Partial<NonNullable<SearchSource["fields"]>>) =>
    update({ fields: { ...source.fields, ...patch } });

  const nameHistory = useFieldHistory(
    `search:${source.id}:name`,
    source.name ?? "",
    (v) => update({ name: v || undefined }),
  );
  const urlHistory = useFieldHistory(
    `search:${source.id}:url`,
    source.url ?? "",
    (v) => update({ url: v || undefined }),
  );
  const resultsPathHistory = useFieldHistory(
    `search:${source.id}:resultsPath`,
    source.fields?.resultsPath ?? "",
    (v) => updateFields({ resultsPath: v || undefined }),
  );
  const titleFieldHistory = useFieldHistory(
    `search:${source.id}:titleField`,
    source.fields?.titleField ?? "",
    (v) => updateFields({ titleField: v || undefined }),
  );
  const urlFieldHistory = useFieldHistory(
    `search:${source.id}:urlField`,
    source.fields?.urlField ?? "",
    (v) => updateFields({ urlField: v || undefined }),
  );
  const contentFieldHistory = useFieldHistory(
    `search:${source.id}:contentField`,
    source.fields?.contentField ?? "",
    (v) => updateFields({ contentField: v || undefined }),
  );
  const toolHistory = useFieldHistory(
    `search:${source.id}:tool`,
    source.tool ?? "",
    (v) => update({ tool: v || undefined }),
  );
  const keyHistory = useFieldHistory(
    `search:${source.id}:key`,
    keyInput,
    setKeyInput,
  );

  const saveKey = async () => {
    const secret = keyInput.trim();
    if (!secret || !source.keyRef) return;
    try {
      await setProviderKey(source.keyRef, secret);
      setKeyInput("");
      setKeyHint(await providerKeyHint(source.keyRef).catch(() => null));
      setError(null);
    } catch {
      setError(t("search.keyFailed"));
    }
  };

  const removeKey = async () => {
    if (!source.keyRef) return;
    try {
      await removeProviderKey(source.keyRef);
      setKeyHint(null);
      setError(null);
    } catch {
      setError(t("search.keyFailed"));
    }
  };

  return (
    <>
      <FieldSet className="gap-3">
        <FieldLegend>{sourceLabel(source)}</FieldLegend>
        <FieldGroup className="gap-3">
          <Field orientation="horizontal">
            <FieldLabel htmlFor="aui-search-name">
              {t("search.name")}
            </FieldLabel>
            <Input
              id="aui-search-name"
              value={source.name ?? ""}
              {...nameHistory}
              placeholder={t(`search.provider.${source.kind}`)}
              className="w-full max-w-md"
              spellCheck={false}
              data-slot="aui_search-name"
            />
          </Field>

          {source.kind === "searxng" && (
            <Field orientation="horizontal">
              <FieldLabel htmlFor="aui-search-searxng-url">
                {t("search.instanceUrl")}
              </FieldLabel>
              <Input
                id="aui-search-searxng-url"
                value={source.url ?? ""}
                {...urlHistory}
                placeholder={t("search.instanceUrlPlaceholder")}
                className="w-full max-w-md"
                spellCheck={false}
                data-slot="aui_search-searxng-url"
              />
            </Field>
          )}

          {source.kind === "http" && (
            <>
              <Field orientation="horizontal">
                <FieldLabel htmlFor="aui-search-http-url">
                  {t("search.endpointUrl")}
                </FieldLabel>
                <Input
                  id="aui-search-http-url"
                  value={source.url ?? ""}
                  {...urlHistory}
                  placeholder={t("search.endpointUrlPlaceholder")}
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
                  value={source.fields?.resultsPath ?? ""}
                  {...resultsPathHistory}
                  placeholder={t("search.resultsPathPlaceholder")}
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
                  value={source.fields?.titleField ?? ""}
                  {...titleFieldHistory}
                  placeholder={t("search.titleFieldPlaceholder")}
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
                  value={source.fields?.urlField ?? ""}
                  {...urlFieldHistory}
                  placeholder={t("search.urlFieldPlaceholder")}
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
                  value={source.fields?.contentField ?? ""}
                  {...contentFieldHistory}
                  placeholder={t("search.contentFieldPlaceholder")}
                  className={cn(mono, "w-full max-w-md text-xs")}
                  spellCheck={false}
                  data-slot="aui_search-http-content"
                />
              </Field>
            </>
          )}

          {source.kind === "mcp" && (
            <>
              <Field orientation="horizontal">
                <FieldLabel htmlFor="aui-search-mcp-url">
                  {t("search.serverUrl")}
                </FieldLabel>
                <Input
                  id="aui-search-mcp-url"
                  value={source.url ?? ""}
                  {...urlHistory}
                  placeholder={t("search.serverUrlPlaceholder")}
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
                  value={source.tool ?? ""}
                  {...toolHistory}
                  placeholder={t("search.toolPlaceholder")}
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
                  {...keyHistory}
                  placeholder={keyHint ?? t("search.keyPlaceholder")}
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
                      onClick={() => setConfirmKeyRemoval(true)}
                      data-slot="aui_search-remove-key"
                    >
                      {t("search.removeKey")}
                    </InputGroupButton>
                  )}
                  <GiftCredentialMenu
                    source={{
                      kind: "search",
                      sourceProfileId: currentProfileId(),
                      sourceId: source.id,
                    }}
                    refreshKey={keyHint}
                    dataSlot="aui_search-gift-key"
                    inInputGroup
                    onError={setError}
                  />
                </InputGroupAddon>
              </InputGroup>
              {error && <p className="text-destructive text-sm">{error}</p>}
            </Field>
          </FieldGroup>
        </FieldSet>
      )}

      <AlertDialog
        open={confirmKeyRemoval}
        onOpenChange={(open) => {
          if (!open) setConfirmKeyRemoval(false);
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
                setConfirmKeyRemoval(false);
                void removeKey();
              }}
            >
              {t("search.removeKey")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
