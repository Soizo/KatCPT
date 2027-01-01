/** Preferences → Agent Edit: the edit form for one agent, opened from its
 * catalog row. Form rows use Field. */

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type FC,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { mono, field } from "@/components/assistant-ui/elements/surfaces";
import {
  CollapsibleContent,
  CollapsibleRoot,
  CollapsibleTrigger,
} from "@/components/assistant-ui/elements/collapsible-root";
import { cn } from "@/lib/utils";
import { DEFAULT_AGENT_CONNECTORS, DEFAULT_AGENT_TOOLS } from "./defaults";
import { CodeInput } from "./code-input";
import { ChoicePicker } from "./choice-picker";
import { isImeComposing } from "./ime";
import { errorMessage } from "./error-message";
import { AgentAvatar } from "./agent-avatar-view";
import { TWEMOJI_AVATAR_CODES, twemojiAvatarValue } from "./agent-avatar";
import { useFieldHistory } from "./field-history";
import { startExternalEdit, type ExternalEditHandle } from "./external-edit";
import { modelName, readCatalog, subscribeCatalog } from "./model-catalog";
import { buildModelGroups, ModelPicker } from "./model-selector";
import { PreferencesSection } from "./preferences-section";
import { PreviewBlock } from "./preview-block";
import { SettingHelp } from "./setting-help";
import {
  DEFAULT_DELIMITERS,
  DEFAULT_PERSONA,
  DEFAULT_REMINDER,
  isValidDelimiters,
  joinSystemPrompt,
  localDate,
  resolveAgentPrompts,
  type PromptSegment,
} from "./prompt-template";
import {
  enabledConnectors,
  modelToolNames,
  TOOL_DEFINITIONS,
  TOOL_GROUPS,
} from "./tool-registry";
import { TOOL_GROUP_ICONS } from "./tool-icons";
import {
  readAgents,
  readPrefs,
  readProviders,
  renameAgentId,
  subscribeUserData,
  writeAgents,
  type Agent,
} from "./user-data";

/** Ids ride in session sidecars and YAML; keep them path-safe and unique. */
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Text fields carry the user's field font by default; the important variant
 * keeps editable code on the Mono slot. */
const monoField = `${mono} font-mono!`;

export function AgentEditSection({
  activeAgentId,
  onSelect,
}: {
  activeAgentId: string | null;
  onSelect: (agentId: string) => void;
}) {
  const { t } = useTranslation();
  // Select stable slices: readAgents builds a fresh object each call, which
  // useSyncExternalStore would loop on.
  const agents = useSyncExternalStore(
    subscribeUserData,
    () => readAgents().agents,
  );
  const [idDraft, setIdDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const current =
    agents.find((agent) => agent.id === activeAgentId) ?? agents[0];
  const tools = current.tools ?? DEFAULT_AGENT_TOOLS;
  const connectors = current.connectors ?? DEFAULT_AGENT_CONNECTORS;
  const delimiters = current.delimiters ?? DEFAULT_DELIMITERS;
  const delimiterSource = `${current.id}\n${delimiters.open}\n${delimiters.close}`;
  const [storedDraft, setStoredDraft] = useState({
    source: delimiterSource,
    open: delimiters.open,
    close: delimiters.close,
    invalid: false,
  });
  // Switching agents or an outside delimiter edit derives fresh drafts on
  // render without an effect; typing writes a draft stamped with its source.
  const draft =
    storedDraft.source === delimiterSource
      ? storedDraft
      : {
          source: delimiterSource,
          open: delimiters.open,
          close: delimiters.close,
          invalid: false,
        };
  const [copiedAgentId, setCopiedAgentId] = useState<string | null>(null);
  const archivedCopied = copiedAgentId === current.id;
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Sample the clock once per mount so the preview stays pure during render.
  const [previewNow] = useState(() => new Date());
  const prefs = useSyncExternalStore(subscribeUserData, readPrefs);
  const providers = useSyncExternalStore(subscribeUserData, readProviders);
  const catalog = useSyncExternalStore(subscribeCatalog, readCatalog);
  const groups = useMemo(
    () => buildModelGroups(providers, catalog, t),
    [providers, catalog, t],
  );

  // The id and delimiter fields commit on blur/Enter, never per keystroke:
  // half-typed symbols or ids must not land in the store.
  useEffect(() => {
    setIdDraft(current.id);
  }, [current.id]);

  useEffect(
    () => () => {
      if (copyTimer.current !== null) clearTimeout(copyTimer.current);
    },
    [],
  );

  // Read the live store so a write never lands on a stale render.
  const updateAgent = (id: string, patch: Partial<Agent>) => {
    const state = readAgents();
    writeAgents({
      ...state,
      agents: state.agents.map((a) => (a.id === id ? { ...a, ...patch } : a)),
    });
  };

  // Undo/redo per field; the keys carry the agent id so switching agents keeps
  // each one's steps apart. The id field stays out: a rename migrates session
  // data, which undoing text cannot undo.
  const nameHistory = useFieldHistory(
    `agent:${current.id}:name`,
    current.name,
    (v) => updateAgent(current.id, { name: v }),
  );

  const avatarFileRef = useRef<HTMLInputElement | null>(null);
  const [avatarError, setAvatarError] = useState(false);
  const [avatarUrlState, setAvatarUrlState] = useState<{
    id: string;
    value: string;
  } | null>(null);
  const currentExternalUrl =
    current.avatar &&
    current.avatar.startsWith("http") &&
    !current.avatar.startsWith("twemoji:")
      ? current.avatar
      : "";
  const avatarUrl =
    avatarUrlState?.id === current.id
      ? avatarUrlState.value
      : currentExternalUrl;
  const commitAvatarUrl = () => {
    const trimmed = avatarUrl.trim();
    if (trimmed !== currentExternalUrl) {
      updateAgent(current.id, { avatar: trimmed || undefined });
    }
  };
  const onAvatarFile = (file: File | undefined) => {
    if (!file) return;
    const okType =
      file.type === "image/png" ||
      file.type === "image/svg+xml" ||
      /\.(png|svg)$/i.test(file.name);
    if (!okType || file.size > 2 * 1024 * 1024) {
      setAvatarError(true);
      return;
    }
    setAvatarError(false);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string")
        updateAgent(current.id, { avatar: reader.result });
    };
    reader.readAsDataURL(file);
  };

  // External editing of system.txt: one session per field, stopped when the
  // agent switches or the view unmounts. Closing the editor applies the result;
  // a failed open surfaces as an error line under the field.
  const externalEdit = useRef<ExternalEditHandle | null>(null);
  const [externalEditing, setExternalEditing] = useState(false);
  const [externalStarting, setExternalStarting] = useState(false);
  const [externalError, setExternalError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      externalEdit.current?.stop();
      externalEdit.current = null;
      setExternalEditing(false);
    };
  }, [current.id]);

  const togglePromptExternal = async () => {
    if (externalEdit.current) {
      externalEdit.current.stop();
      externalEdit.current = null;
      setExternalEditing(false);
      return;
    }
    if (externalStarting) return;
    setExternalStarting(true);
    setExternalError(null);
    let handle: ExternalEditHandle;
    try {
      handle = startExternalEdit({
        name: "system.txt",
        value: current.systemPrompt ?? "",
        onApply: (contents) =>
          updateAgent(current.id, { systemPrompt: contents || undefined }),
      });
    } catch (error: unknown) {
      setExternalError(errorMessage(error));
      setExternalStarting(false);
      return;
    }
    externalEdit.current = handle;
    setExternalEditing(true);
    setExternalStarting(false);
    try {
      await handle.done;
    } catch (error: unknown) {
      if (externalEdit.current === handle) {
        setExternalError(errorMessage(error));
      }
    } finally {
      if (externalEdit.current === handle) {
        externalEdit.current = null;
        setExternalEditing(false);
      }
    }
  };

  const commitDelimiters = () => {
    const next = { open: draft.open, close: draft.close };
    if (!isValidDelimiters(next)) {
      setStoredDraft({ ...draft, invalid: true });
      return;
    }
    setStoredDraft({ ...draft, invalid: false });
    if (next.open !== delimiters.open || next.close !== delimiters.close) {
      updateAgent(current.id, { delimiters: next });
    }
  };

  const copyArchivedScript = async () => {
    const script = current.variables;
    if (!script) return;
    try {
      await navigator.clipboard.writeText(script);
      setCopiedAgentId(current.id);
      if (copyTimer.current !== null) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => {
        copyTimer.current = null;
        setCopiedAgentId(null);
      }, 1500);
    } catch {
      // Clipboard unavailable or denied: leave the label unchanged.
    }
  };

  // Live preview: pure literal substitution from built-in variables, derived
  // synchronously so it never lags behind the form or runs archived scripts.
  // Session tool overrides and the picker's model only apply on a real run.
  const preview = useMemo(() => {
    const enabled = enabledConnectors(connectors, prefs.connect);
    // Model ids may contain slashes (openrouter).
    const [modelProvider, ...modelRest] = (
      current.defaultModel?.value ?? ""
    ).split("/");
    const systemText = joinSystemPrompt(
      current.systemPrompt,
      current.systemPromptExtra,
    );
    return {
      ...resolveAgentPrompts({
        context: {
          name: current.name,
          agentId: current.id,
          today: localDate(previewNow),
          now: previewNow.toISOString(),
          language: prefs.language,
          tools: modelToolNames(tools, enabled),
          connects: enabled,
          model: current.defaultModel
            ? modelName(modelProvider, modelRest.join("/"))
            : "",
        },
        delimiters,
        system: systemText,
        ...(current.reminder !== undefined
          ? { reminder: current.reminder }
          : {}),
      }),
    };
  }, [
    current.id,
    current.name,
    current.systemPrompt,
    current.systemPromptExtra,
    current.reminder,
    current.defaultModel,
    delimiters,
    tools,
    connectors,
    prefs.language,
    prefs.connect,
    previewNow,
  ]);

  const commitId = async () => {
    const oldId = current.id;
    const newId = idDraft.trim();
    if (!newId || newId === oldId) {
      setIdDraft(oldId);
      return;
    }
    if (
      !ID_PATTERN.test(newId) ||
      readAgents().agents.some((a) => a.id === newId)
    ) {
      setError(t("agent.idInvalid"));
      setIdDraft(oldId);
      return;
    }
    setError(null);
    await renameAgentId(oldId, newId);
    // Keep editing the renamed agent: the old id no longer resolves and the
    // section would otherwise fall back to the first agent.
    onSelect(newId);
  };

  return (
    <div className="flex flex-col gap-5" data-slot="aui_agent-edit-section">
      <FieldSet className="gap-3">
        <FieldLegend>{t("preferences.section.agent")}</FieldLegend>
        <FieldGroup className="gap-3">
          <Field orientation="horizontal" className="justify-between">
            <FieldLabel htmlFor="aui-agent-edit-target">
              {t("agents.label")}
            </FieldLabel>
            <ChoicePicker
              id="aui-agent-edit-target"
              value={current.id}
              items={agents.map((agent) => ({
                value: agent.id,
                label: agent.name,
              }))}
              onValueChange={onSelect}
              dataSlot="aui_agent-edit-target"
            />
          </Field>
          <Field orientation="horizontal">
            <FieldLabel htmlFor="aui-agent-name">{t("agent.name")}</FieldLabel>
            <Input
              id="aui-agent-name"
              value={current.name}
              {...nameHistory}
              className="w-full max-w-sm"
              data-slot="aui_agent-name"
            />
          </Field>
          <Field className="gap-2.5">
            <div className="flex items-center justify-between">
              <FieldLabel>{t("agent.avatar")}</FieldLabel>
              {current.avatar && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => updateAgent(current.id, { avatar: undefined })}
                  data-slot="aui_agent-avatar-clear"
                >
                  {t("agent.avatarClear")}
                </Button>
              )}
            </div>
            <div className="flex items-center gap-3">
              <AgentAvatar
                avatar={current.avatar}
                name={current.name}
                className="size-12 border text-lg"
              />
              <div className="flex flex-1 flex-col gap-2">
                <Input
                  value={avatarUrl}
                  onChange={(e) =>
                    setAvatarUrlState({
                      id: current.id,
                      value: e.target.value,
                    })
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !isImeComposing(e))
                      commitAvatarUrl();
                    if (e.key === "Escape") {
                      setAvatarUrlState({
                        id: current.id,
                        value: currentExternalUrl,
                      });
                    }
                  }}
                  onBlur={commitAvatarUrl}
                  placeholder={t("agent.avatarUrlPlaceholder")}
                  className="w-full"
                  data-slot="aui_agent-avatar-url"
                />
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => avatarFileRef.current?.click()}
                    data-slot="aui_agent-avatar-upload"
                  >
                    {t("agent.avatarUpload")}
                  </Button>
                  <input
                    ref={avatarFileRef}
                    type="file"
                    accept="image/png,image/svg+xml,.png,.svg"
                    className="hidden"
                    onChange={(e) => {
                      onAvatarFile(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                </div>
              </div>
            </div>
            {avatarError && (
              <p role="alert" className="text-destructive text-xs">
                {t("agent.avatarTooLarge")}
              </p>
            )}
            <div className="grid grid-cols-10 gap-1.5">
              {TWEMOJI_AVATAR_CODES.map((code) => {
                const value = twemojiAvatarValue(code);
                const selected = current.avatar === value;
                return (
                  <button
                    key={code}
                    type="button"
                    aria-pressed={selected}
                    aria-label={code}
                    onClick={() => updateAgent(current.id, { avatar: value })}
                    className={cn(
                      "flex size-8 items-center justify-center rounded-lg transition-colors hover:bg-foreground/[0.06]",
                      selected &&
                        "bg-foreground/[0.08] ring-1 ring-foreground/20",
                    )}
                    data-slot={`aui_agent-avatar-twemoji-${code}`}
                  >
                    <img
                      src={`/avatars/twemoji/${code}.svg`}
                      alt=""
                      className="size-6"
                      draggable={false}
                    />
                  </button>
                );
              })}
            </div>
          </Field>
          <Field orientation="horizontal">
            <FieldLabel htmlFor="aui-agent-id">{t("agent.id")}</FieldLabel>
            <Input
              id="aui-agent-id"
              value={idDraft}
              onChange={(e) => setIdDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !isImeComposing(e)) void commitId();
                if (e.key === "Escape") setIdDraft(current.id);
              }}
              onBlur={() => void commitId()}
              className={cn(monoField, "w-full max-w-sm text-xs")}
              data-slot="aui_agent-id"
            />
          </Field>
          <Field orientation="horizontal" className="justify-between">
            <FieldLabel htmlFor="aui-agent-use-last-used">
              {t("agent.defaultModel.useLastUsed")}
            </FieldLabel>
            <Switch
              id="aui-agent-use-last-used"
              checked={!current.defaultModel}
              onCheckedChange={(useLast) =>
                updateAgent(current.id, {
                  defaultModel: useLast
                    ? undefined
                    : (current.lastModel ?? {
                        value: groups.flatMap((g) => g.models)[0]?.id ?? "",
                      }),
                })
              }
              data-slot="aui_agent-use-last-used"
            />
          </Field>
          {current.defaultModel && (
            <Field orientation="horizontal">
              <FieldTitle>{t("agent.defaultModel")}</FieldTitle>
              <ModelPicker
                groups={groups}
                value={current.defaultModel.value}
                effort={current.defaultModel.effort ?? ""}
                onValueChange={(value) =>
                  updateAgent(current.id, {
                    defaultModel: {
                      value,
                      ...(current.defaultModel?.effort
                        ? { effort: current.defaultModel.effort }
                        : {}),
                    },
                  })
                }
                onEffortChange={(effort) =>
                  updateAgent(current.id, {
                    defaultModel: {
                      value:
                        current.defaultModel?.value ??
                        groups.flatMap((g) => g.models)[0]?.id ??
                        "",
                      ...(effort ? { effort } : {}),
                    },
                  })
                }
              />
            </Field>
          )}
          {error && <p className="text-destructive text-sm">{error}</p>}
        </FieldGroup>
      </FieldSet>

      <FieldSet className="gap-3">
        <FieldLegend>{t("preferences.section.tools")}</FieldLegend>
        <div className="flex flex-col gap-3">
          {TOOL_GROUPS.map((group) => {
            const GroupIcon = TOOL_GROUP_ICONS[group.id];
            const disabledGroups = current.disabledToolGroups ?? [];
            const groupActive = !disabledGroups.includes(group.id);
            return (
              <div key={group.labelKey} className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between pr-1">
                  <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
                    <GroupIcon className="size-3.5" />
                    {t(group.labelKey)}
                  </span>
                  <Switch
                    size="sm"
                    aria-label={t(group.labelKey)}
                    checked={groupActive}
                    onCheckedChange={(value) => {
                      const next = value
                        ? disabledGroups.filter((id) => id !== group.id)
                        : [...new Set([...disabledGroups, group.id])];
                      updateAgent(current.id, { disabledToolGroups: next });
                    }}
                    data-slot={`aui_agent-tool-group-${group.id}`}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {group.tools.map((id) => {
                    const enabled = tools[id];
                    const labelKey = TOOL_DEFINITIONS.find(
                      (item) => item.id === id,
                    )!.labelKey;
                    return (
                      <Button
                        key={id}
                        type="button"
                        size="sm"
                        variant={enabled ? "secondary" : "ghost"}
                        aria-pressed={enabled}
                        onClick={() =>
                          updateAgent(current.id, {
                            tools: { ...tools, [id]: !enabled },
                          })
                        }
                        className={cn(
                          "justify-start",
                          !enabled && "text-muted-foreground opacity-70",
                        )}
                        data-slot={`aui_agent-tool-${id}`}
                      >
                        {t(labelKey)}
                      </Button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </FieldSet>

      <FieldSet className="gap-3">
        <FieldLegend>{t("preferences.section.connectors")}</FieldLegend>
        <FieldGroup className="gap-3">
          <Field orientation="horizontal" className="justify-between">
            <FieldLabel htmlFor="aui-agent-github">
              {t("agent.connector.github")}
            </FieldLabel>
            <Switch
              id="aui-agent-github"
              checked={connectors.github}
              onCheckedChange={(value) =>
                updateAgent(current.id, {
                  connectors: { ...connectors, github: value },
                })
              }
              data-slot="aui_agent-connector-github"
            />
          </Field>
          <Field orientation="horizontal" className="justify-between">
            <FieldLabel htmlFor="aui-agent-mail">
              {t("agent.connector.mail")}
            </FieldLabel>
            <Switch
              id="aui-agent-mail"
              checked={connectors.mail}
              onCheckedChange={(value) =>
                updateAgent(current.id, {
                  connectors: { ...connectors, mail: value },
                })
              }
              data-slot="aui_agent-connector-mail"
            />
          </Field>
          <Field orientation="horizontal" className="justify-between">
            <FieldLabel htmlFor="aui-agent-gmail">
              {t("agent.connector.gmail")}
            </FieldLabel>
            <Switch
              id="aui-agent-gmail"
              checked={connectors.gmail}
              onCheckedChange={(value) =>
                updateAgent(current.id, {
                  connectors: { ...connectors, gmail: value },
                })
              }
              data-slot="aui_agent-connector-gmail"
            />
          </Field>
        </FieldGroup>
      </FieldSet>

      <PreferencesSection title={t("agent.delimiters")}>
        <FieldGroup className="gap-3">
          <Field orientation="horizontal" className="justify-between">
            <div className="flex items-center gap-2">
              <FieldLabel htmlFor="aui-agent-delimiter-open">
                {t("agent.delimiterOpen")}
              </FieldLabel>
              <Input
                id="aui-agent-delimiter-open"
                value={draft.open}
                onChange={(e) =>
                  setStoredDraft({ ...draft, open: e.target.value })
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !isImeComposing(e))
                    commitDelimiters();
                  if (e.key === "Escape") {
                    setStoredDraft({
                      source: delimiterSource,
                      open: delimiters.open,
                      close: delimiters.close,
                      invalid: false,
                    });
                  }
                }}
                onBlur={commitDelimiters}
                className={cn(monoField, "w-24 text-xs")}
                data-slot="aui_agent-delimiter-open"
              />
            </div>
            <div className="flex items-center gap-2">
              <FieldLabel htmlFor="aui-agent-delimiter-close">
                {t("agent.delimiterClose")}
              </FieldLabel>
              <Input
                id="aui-agent-delimiter-close"
                value={draft.close}
                onChange={(e) =>
                  setStoredDraft({ ...draft, close: e.target.value })
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !isImeComposing(e))
                    commitDelimiters();
                  if (e.key === "Escape") {
                    setStoredDraft({
                      source: delimiterSource,
                      open: delimiters.open,
                      close: delimiters.close,
                      invalid: false,
                    });
                  }
                }}
                onBlur={commitDelimiters}
                className={cn(monoField, "w-24 text-xs")}
                data-slot="aui_agent-delimiter-close"
              />
            </div>
          </Field>
          {draft.invalid && (
            <p role="alert" className="text-destructive text-sm">
              {t("agent.delimitersInvalid")}
            </p>
          )}
          {current.legacyPattern && (
            <Field orientation="horizontal">
              <FieldLabel htmlFor="aui-agent-legacy-pattern">
                {t("agent.legacyPattern")}
              </FieldLabel>
              <Input
                id="aui-agent-legacy-pattern"
                value={current.legacyPattern}
                readOnly
                className={cn(monoField, "w-full max-w-sm text-xs")}
                data-slot="aui_agent-legacy-pattern"
              />
            </Field>
          )}
          <div
            className={cn(field, "flex flex-col gap-1 rounded-xl px-3 py-2")}
            data-slot="aui_agent-variables-table"
          >
            {Object.entries(preview.vars).map(([name, value]) => (
              <div key={name} className="flex items-baseline gap-3 text-xs">
                <span className={cn(mono, "text-muted-foreground shrink-0")}>
                  {name}
                </span>
                <span className={cn(mono, "font-mono! break-all")}>
                  {value || "—"}
                </span>
              </div>
            ))}
            {preview.unknown.map((name) => (
              <p key={name} className="text-destructive text-xs">
                {t("agent.unknownVariable", { name })}
              </p>
            ))}
          </div>
          <PreviewCollapsible label={t("agent.previewSystem")}>
            {preview.systemSegments.length ? (
              <PromptSegments segments={preview.systemSegments} />
            ) : (
              "—"
            )}
          </PreviewCollapsible>
          <PreviewCollapsible label={t("agent.previewReminder")}>
            {preview.reminderSegments.length ? (
              <PromptSegments segments={preview.reminderSegments} />
            ) : (
              "—"
            )}
          </PreviewCollapsible>
        </FieldGroup>
      </PreferencesSection>

      <PreferencesSection
        title={t("preferences.section.persona")}
        action={
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="xs"
              disabled={externalStarting}
              onClick={() => void togglePromptExternal()}
              data-slot="aui_agent-prompt-external"
            >
              {t(externalEditing ? "agent.doneEditing" : "agent.openInEditor")}
            </Button>
            <Button
              variant="ghost"
              size="xs"
              onClick={() =>
                updateAgent(current.id, { systemPrompt: DEFAULT_PERSONA })
              }
              data-slot="aui_agent-prompt-reset"
            >
              {t("agent.reset")}
            </Button>
          </div>
        }
      >
        <FieldGroup className="gap-3">
          <Field>
            <CodeInput
              id="aui-agent-prompt"
              aria-label={t("agent.prompt")}
              value={current.systemPrompt ?? ""}
              onChange={(value) =>
                updateAgent(current.id, { systemPrompt: value || undefined })
              }
              language="markdown"
              multiline
              readOnly={externalEditing}
              className={cn(
                monoField,
                "field-sizing-fixed min-h-96 resize-y text-xs",
              )}
              data-slot="aui_agent-prompt"
            />
          </Field>
          <Field>
            {/* The user's own addition: appended to the persona verbatim at
                send time, untouched by Reset, and empty without a placeholder. */}
            <CodeInput
              id="aui-agent-prompt-extra"
              aria-label={t("agent.promptExtra")}
              value={current.systemPromptExtra ?? ""}
              onChange={(value) =>
                updateAgent(current.id, {
                  systemPromptExtra: value || undefined,
                })
              }
              language="markdown"
              multiline
              readOnly={externalEditing}
              className={cn(
                monoField,
                "field-sizing-fixed min-h-32 resize-y text-xs",
              )}
              data-slot="aui_agent-prompt-extra"
            />
          </Field>
          {externalError && (
            <p className="text-destructive text-sm">{externalError}</p>
          )}
          <SettingHelp helpKey="externalEditor" />
        </FieldGroup>
      </PreferencesSection>

      <PreferencesSection
        title={t("preferences.section.reminder")}
        action={
          <Button
            variant="ghost"
            size="xs"
            onClick={() =>
              updateAgent(current.id, {
                reminder: DEFAULT_REMINDER,
              })
            }
            data-slot="aui_agent-reminder-reset"
          >
            {t("agent.reset")}
          </Button>
        }
      >
        <FieldGroup className="gap-3">
          <Field>
            <Textarea
              id="aui-agent-reminder"
              aria-label={t("agent.reminder")}
              value={current.reminder ?? ""}
              onChange={(e) =>
                updateAgent(current.id, { reminder: e.target.value })
              }
              className={cn(
                monoField,
                "field-sizing-fixed min-h-32 resize-y text-xs",
              )}
              data-slot="aui_agent-reminder"
            />
          </Field>
        </FieldGroup>
      </PreferencesSection>

      {current.variables?.trim() ? (
        <FieldSet className="gap-3">
          <FieldLegend className="flex items-center justify-between gap-2">
            {t("agent.archivedScript")}
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => void copyArchivedScript()}
              data-slot="aui_agent-archived-script-copy"
            >
              {archivedCopied
                ? t("preferences.licenses.copied")
                : t("agent.copyScript")}
            </Button>
          </FieldLegend>
          <FieldGroup className="gap-3">
            <Field>
              <Textarea
                value={current.variables}
                readOnly
                aria-label={t("agent.archivedScript")}
                className={cn(
                  monoField,
                  "field-sizing-fixed min-h-32 resize-y text-xs",
                )}
                data-slot="aui_agent-archived-script"
              />
            </Field>
          </FieldGroup>
        </FieldSet>
      ) : null}
    </div>
  );
}

/** Resolved prompt text with the variable-substituted runs underlined, so the
 *  preview shows exactly what each placeholder replaced. */
const PromptSegments: FC<{ segments: PromptSegment[] }> = ({ segments }) => (
  <>
    {segments.map((segment, index) => (
      <span
        key={index}
        className={
          segment.substituted
            ? "underline decoration-foreground/40 underline-offset-2"
            : undefined
        }
      >
        {segment.text}
      </span>
    ))}
  </>
);

/** A resolved preview folds under its label so the variable table stays the
 *  open summary; the motion mirrors the registry collapsible elsewhere. */
const PreviewCollapsible: FC<{ label: string; children: ReactNode }> = ({
  label,
  children,
}) => (
  <CollapsibleRoot
    className="flex flex-col gap-1"
    style={{ "--animation-duration": "200ms" } as CSSProperties}
    data-slot="aui_agent-preview"
  >
    <CollapsibleTrigger className="group/trigger flex w-fit items-center gap-2.5 text-start">
      <span className={cn(mono, "text-muted-foreground")}>{label}</span>
      <ChevronDown
        className={cn(
          "size-3.5 shrink-0 text-muted-foreground",
          "transition-transform duration-(--animation-duration) ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none",
          "-rotate-90 group-data-open/trigger:rotate-0 group-data-panel-open/trigger:rotate-0",
        )}
      />
    </CollapsibleTrigger>
    <CollapsibleContent
      className={cn(
        "relative overflow-hidden outline-none",
        "ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:animate-none",
        "data-closed:animate-collapsible-up data-open:animate-collapsible-down",
        "data-closed:fill-mode-forwards data-closed:pointer-events-none",
        "[--tw-duration:var(--animation-duration)]",
      )}
    >
      <PreviewBlock>{children}</PreviewBlock>
    </CollapsibleContent>
  </CollapsibleRoot>
);
