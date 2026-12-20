/** Preferences → Service Agents: helpers that run for the profile instead of
 * inside a chat. The Namer names sessions; Read Aloud speaks messages through
 * a user-connected speech endpoint. Form rows use Field, the same shape as
 * Agent Edit. */

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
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
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { ChoicePicker } from "./choice-picker";
import { clearSpeechCache, runSpeechTest } from "./speech";
import { buildModelGroups, ModelPicker } from "./model-selector";
import { readCatalog, subscribeCatalog } from "./model-catalog";
import { errorMessage } from "./error-message";
import { useFieldHistory } from "./field-history";
import {
  providerKeyHint,
  readPrefs,
  readProviders,
  removeProviderKey,
  setProviderKey,
  subscribeUserData,
  ttsKeyRef,
  writePrefs,
  type Prefs,
} from "./user-data";

export function ServiceAgentsSection() {
  const { t } = useTranslation();
  const prefs = useSyncExternalStore(subscribeUserData, readPrefs);
  const providers = useSyncExternalStore(subscribeUserData, readProviders);
  const catalog = useSyncExternalStore(subscribeCatalog, readCatalog);
  const groups = useMemo(
    () => buildModelGroups(providers, catalog, t),
    [providers, catalog, t],
  );
  const namer = prefs.services.namer;

  /** Read the live store so a write never lands on a stale render. */
  const updateNamer = (patch: Partial<Prefs["services"]["namer"]>) => {
    const current = readPrefs();
    writePrefs({
      ...current,
      services: {
        ...current.services,
        namer: { ...current.services.namer, ...patch },
      },
    });
  };

  const updateSpeech = (patch: Partial<Prefs["services"]["speech"]>) => {
    const current = readPrefs();
    writePrefs({
      ...current,
      services: {
        ...current.services,
        speech: { ...current.services.speech, ...patch },
      },
    });
  };

  return (
    <div className="flex flex-col gap-5" data-slot="aui_service-agents-section">
      <FieldSet className="gap-3">
        <FieldLegend>{t("preferences.service.namer")}</FieldLegend>
        <FieldGroup className="gap-3">
          <Field orientation="horizontal">
            <FieldTitle>{t("preferences.service.model")}</FieldTitle>
            <ModelPicker
              groups={groups}
              allowDeselect
              value={namer.model?.value}
              // No default pick: until the Namer has a model, titles come
              // from the first user message and the trigger says so.
              defaultValue=""
              effort={namer.model?.effort ?? ""}
              onValueChange={(value) =>
                updateNamer({
                  model: {
                    value,
                    ...(namer.model?.effort
                      ? { effort: namer.model.effort }
                      : {}),
                  },
                })
              }
              onEffortChange={(effort) =>
                updateNamer({
                  model: {
                    value:
                      namer.model?.value ??
                      groups.flatMap((group) => group.models)[0]?.id ??
                      "",
                    ...(effort ? { effort } : {}),
                  },
                })
              }
            />
          </Field>
          <Field orientation="horizontal" className="justify-between">
            <FieldLabel htmlFor="aui-service-namer-auto">
              {t("preferences.service.namer.auto")}
            </FieldLabel>
            <Switch
              id="aui-service-namer-auto"
              checked={namer.auto}
              onCheckedChange={(auto) => updateNamer({ auto })}
              data-slot="aui_service-namer-auto"
            />
          </Field>
        </FieldGroup>
      </FieldSet>
      <ReadAloudSettings />
      <FieldSet className="gap-3">
        <FieldLegend>{t("preferences.service.speech")}</FieldLegend>
        <FieldGroup className="gap-3">
          <Field orientation="horizontal">
            <FieldTitle>{t("preferences.service.model")}</FieldTitle>
            <ModelPicker
              groups={groups}
              allowDeselect
              value={prefs.services.speech.model?.value}
              defaultValue=""
              effort={prefs.services.speech.model?.effort ?? ""}
              onValueChange={(value) =>
                updateSpeech({
                  model: {
                    value,
                    ...(prefs.services.speech.model?.effort
                      ? { effort: prefs.services.speech.model.effort }
                      : {}),
                  },
                })
              }
              onEffortChange={(effort) =>
                updateSpeech({
                  model: {
                    value:
                      prefs.services.speech.model?.value ??
                      groups.flatMap((group) => group.models)[0]?.id ??
                      "",
                    ...(effort ? { effort } : {}),
                  },
                })
              }
            />
          </Field>
        </FieldGroup>
      </FieldSet>
    </div>
  );
}

/** Read Aloud: an OpenAI-compatible /audio/speech endpoint the user connects
 * (local or online). The key rides the keychain behind a masked hint, like the
 * search and provider credentials. */
function ReadAloudSettings() {
  const { t } = useTranslation();
  const prefs = useSyncExternalStore(subscribeUserData, readPrefs);
  const tts = prefs.services.tts;
  const keyRef = ttsKeyRef();
  const [keyInput, setKeyInput] = useState("");
  const [keyHint, setKeyHint] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [test, setTest] = useState<
    | { status: "idle" | "testing" }
    | { status: "ok" }
    | { status: "error"; message: string }
  >({ status: "idle" });

  const runTest = async () => {
    setTest({ status: "testing" });
    const message = await runSpeechTest();
    setTest(message ? { status: "error", message } : { status: "ok" });
  };

  const [cacheCleared, setCacheCleared] = useState(false);
  const clearCache = () => {
    clearSpeechCache();
    setCacheCleared(true);
    window.setTimeout(() => setCacheCleared(false), 2000);
  };

  useEffect(() => {
    let active = true;
    void providerKeyHint(keyRef)
      .then((hint) => {
        if (active) setKeyHint(hint);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [keyRef]);

  const updateTts = (patch: Partial<Prefs["services"]["tts"]>) => {
    const current = readPrefs();
    writePrefs({
      ...current,
      services: {
        ...current.services,
        tts: { ...current.services.tts, ...patch },
      },
    });
  };

  const baseUrlHistory = useFieldHistory(
    "services:tts:baseUrl",
    tts.baseUrl,
    (v) => updateTts({ baseUrl: v }),
  );
  const modelHistory = useFieldHistory("services:tts:model", tts.model, (v) =>
    updateTts({ model: v }),
  );
  const voiceHistory = useFieldHistory("services:tts:voice", tts.voice, (v) =>
    updateTts({ voice: v }),
  );
  const keyHistory = useFieldHistory("services:tts:key", keyInput, setKeyInput);

  const saveKey = async () => {
    const secret = keyInput.trim();
    if (!secret) return;
    try {
      await setProviderKey(keyRef, secret);
      updateTts({ keyRef });
      setKeyInput("");
      setKeyHint(await providerKeyHint(keyRef).catch(() => null));
      setError(null);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };

  const removeKey = async () => {
    try {
      await removeProviderKey(keyRef);
      updateTts({ keyRef: undefined });
      setKeyHint(null);
      setError(null);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };

  return (
    <FieldSet className="gap-3">
      <FieldLegend>{t("preferences.service.tts")}</FieldLegend>
      <FieldGroup className="gap-3">
        <Field orientation="horizontal" className="justify-between">
          <FieldLabel htmlFor="aui-service-tts-enabled">
            {t("preferences.service.tts.enabled")}
          </FieldLabel>
          <Switch
            id="aui-service-tts-enabled"
            checked={tts.enabled}
            onCheckedChange={(enabled) => updateTts({ enabled })}
            data-slot="aui_service-tts-enabled"
          />
        </Field>
        <Field orientation="horizontal">
          <FieldLabel htmlFor="aui-service-tts-url">
            {t("preferences.service.tts.baseUrl")}
          </FieldLabel>
          <Input
            id="aui-service-tts-url"
            value={tts.baseUrl}
            {...baseUrlHistory}
            placeholder="https://api.openai.com/v1"
            className="w-full max-w-md"
            data-slot="aui_service-tts-url"
          />
        </Field>
        <Field orientation="horizontal">
          <FieldLabel htmlFor="aui-service-tts-model">
            {t("preferences.service.tts.model")}
          </FieldLabel>
          <Input
            id="aui-service-tts-model"
            value={tts.model}
            {...modelHistory}
            placeholder="tts-1"
            className="w-full max-w-md"
            data-slot="aui_service-tts-model"
          />
        </Field>
        <Field orientation="horizontal">
          <FieldLabel htmlFor="aui-service-tts-voice">
            {t("preferences.service.tts.voice")}
          </FieldLabel>
          <Input
            id="aui-service-tts-voice"
            value={tts.voice}
            {...voiceHistory}
            placeholder="alloy"
            className="w-full max-w-md"
            data-slot="aui_service-tts-voice"
          />
        </Field>
        <Field orientation="horizontal">
          <FieldTitle>{t("preferences.service.tts.format")}</FieldTitle>
          <ChoicePicker
            value={tts.format}
            items={["wav", "mp3", "flac", "ogg", "aac", "opus"].map(
              (format) => ({
                value: format,
                label: format,
              }),
            )}
            onValueChange={(format) => updateTts({ format })}
            label={t("preferences.service.tts.format")}
            dataSlot="aui_service-tts-format"
          />
        </Field>
        <Field orientation="horizontal">
          <FieldLabel htmlFor="aui-service-tts-key">
            {t("preferences.service.tts.key")}
          </FieldLabel>
          <InputGroup className="w-full max-w-md">
            <InputGroupInput
              id="aui-service-tts-key"
              type="password"
              value={keyInput}
              {...keyHistory}
              placeholder={
                keyHint ?? t("preferences.service.tts.keyPlaceholder")
              }
              data-slot="aui_service-tts-key"
            />
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                size="sm"
                onClick={() => void saveKey()}
                disabled={!keyInput.trim()}
                data-slot="aui_service-tts-save-key"
              >
                {t("preferences.service.tts.saveKey")}
              </InputGroupButton>
              {keyHint !== null && (
                <InputGroupButton
                  size="sm"
                  className="hover:text-destructive"
                  onClick={() => setConfirmRemove(true)}
                  data-slot="aui_service-tts-remove-key"
                >
                  {t("preferences.service.tts.removeKey")}
                </InputGroupButton>
              )}
            </InputGroupAddon>
          </InputGroup>
          {error && <p className="text-destructive text-sm">{error}</p>}
        </Field>
        <Field orientation="horizontal">
          <FieldTitle>{t("preferences.service.tts.test")}</FieldTitle>
          <div className="flex items-center gap-3">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void runTest()}
              disabled={test.status === "testing"}
              data-slot="aui_service-tts-test"
            >
              {test.status === "testing"
                ? t("preferences.service.tts.testing")
                : t("preferences.service.tts.testButton")}
            </Button>
            {test.status === "ok" && (
              <span className="text-muted-foreground text-xs">
                {t("preferences.service.tts.testOk")}
              </span>
            )}
          </div>
        </Field>
        <Field orientation="horizontal">
          <FieldTitle>{t("preferences.service.tts.cache")}</FieldTitle>
          <div className="flex items-center gap-3">
            <Button
              variant="outline"
              size="sm"
              onClick={clearCache}
              data-slot="aui_service-tts-clear-cache"
            >
              {t("preferences.service.tts.clearCache")}
            </Button>
            {cacheCleared && (
              <span className="text-muted-foreground text-xs">
                {t("preferences.service.tts.cacheCleared")}
              </span>
            )}
          </div>
        </Field>
      </FieldGroup>
      {test.status === "error" && (
        <p
          data-slot="aui_service-tts-test-error"
          className="text-destructive border-destructive/30 bg-destructive/5 rounded-xl border px-3 py-2 text-xs break-words whitespace-pre-wrap"
        >
          {test.message}
        </p>
      )}
      <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("preferences.service.tts.removeKeyTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("preferences.service.tts.removeKeyDescription")}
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
              {t("preferences.service.tts.removeKey")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </FieldSet>
  );
}
