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
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
} from "@/components/ui/input-group";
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
import { errorMessage } from "./error-message";
import { useFieldHistory } from "./field-history";
import { startExternalEdit, type ExternalEditHandle } from "./external-edit";
import { modelName, readCatalog, subscribeCatalog } from "./model-catalog";
import { buildModelGroups, ModelPicker } from "./model-selector";
import { PreferencesSection } from "./preferences-section";
import { PreviewBlock } from "./preview-block";
import {
  DEFAULT_PERSONA,
  DEFAULT_REMINDER,
  DEFAULT_VARIABLES_SCRIPT,
  joinSystemPrompt,
  localDate,
  localDateTime,
  normalizeTemplate,
  resolvePromptSegments,
  templateError,
  type PromptSegment,
} from "./prompt-template";
import { resolveAgentPrompts } from "./prompt-worker-client";
import {
  enabledConnectors,
  modelToolNames,
  TOOL_DEFINITIONS,
  type ToolId,
} from "./tool-registry";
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

/** The flags the template accepts, in the order they are written. Global
 * replacement is required, so `g` is always on. */
const FLAG_OPTIONS = [
  { id: "g", labelKey: "agent.flag.global" },
  { id: "i", labelKey: "agent.flag.ignoreCase" },
  { id: "m", labelKey: "agent.flag.multiline" },
  { id: "s", labelKey: "agent.flag.dotAll" },
  { id: "u", labelKey: "agent.flag.unicode" },
] as const;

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
  const template = normalizeTemplate(current.template);
  const templateIssue = templateError(template);
  const [preview, setPreview] = useState<{
    agentId: string;
    system: string;
    reminder: string;
    systemSegments: PromptSegment[];
    reminderSegments: PromptSegment[];
    vars: Record<string, string>;
    unknown: string[];
  } | null>(null);
  const [previewError, setPreviewError] = useState<{
    agentId: string;
    message: string;
  } | null>(null);
  const prefs = useSyncExternalStore(subscribeUserData, readPrefs);
  const providers = useSyncExternalStore(subscribeUserData, readProviders);
  const catalog = useSyncExternalStore(subscribeCatalog, readCatalog);
  const groups = useMemo(
    () => buildModelGroups(providers, catalog, t),
    [providers, catalog, t],
  );

  // The id field commits on blur/Enter, never per keystroke: a rename
  // migrates session sidecars, so half-typed ids must not land.
  useEffect(() => {
    setIdDraft(current.id);
  }, [current.id]);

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
  const promptHistory = useFieldHistory(
    `agent:${current.id}:systemPrompt`,
    current.systemPrompt ?? "",
    (v) => updateAgent(current.id, { systemPrompt: v || undefined }),
  );
  const promptExtraHistory = useFieldHistory(
    `agent:${current.id}:systemPromptExtra`,
    current.systemPromptExtra ?? "",
    (v) => updateAgent(current.id, { systemPromptExtra: v || undefined }),
  );

  // External editing of the Variables script: one session per field, stopped
  // when the agent switches or the view unmounts. Closing the editor applies
  // the result; a failed open surfaces as an error line under the field.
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

  const toggleVariablesExternal = async () => {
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
        name: "variables.ts",
        value: current.variables ?? "",
        onApply: (contents) =>
          updateAgent(current.id, { variables: contents || undefined }),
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

  // Live preview: any prompt-shaping edit re-resolves after a short quiet
  // period, so the variable table and the folded previews always match the
  // form. The preview shows the agent's configuration; session overrides and
  // the picker's model only apply on a real run.
  useEffect(() => {
    let active = true;
    const handle = setTimeout(() => {
      const now = new Date();
      const template = normalizeTemplate(current.template);
      const connects = enabledConnectors(connectors, prefs.connect);
      // Model ids may contain slashes (openrouter).
      const [modelProvider, ...modelRest] = (
        current.defaultModel?.value ?? ""
      ).split("/");
      const systemText = joinSystemPrompt(
        current.systemPrompt,
        current.systemPromptExtra,
      );
      const reminder =
        current.reminder !== undefined
          ? current.reminder
          : systemText
            ? DEFAULT_REMINDER
            : undefined;
      resolveAgentPrompts({
        ...(current.variables ? { script: current.variables } : {}),
        context: {
          name: current.name,
          agentId: current.id,
          today: localDate(now),
          now: now.toISOString(),
          localDateTime: localDateTime(now),
          language: prefs.language,
          tools: modelToolNames(tools, connects.includes("github")),
          connects,
          model: current.defaultModel
            ? modelName(modelProvider, modelRest.join("/"))
            : "",
        },
        template,
        system: systemText,
        ...(reminder !== undefined ? { reminder } : {}),
      })
        .then((result) => {
          if (!active) return;
          setPreview({
            agentId: current.id,
            ...result,
            systemSegments: resolvePromptSegments(
              systemText,
              result.vars,
              template,
            ),
            reminderSegments:
              reminder !== undefined
                ? resolvePromptSegments(reminder, result.vars, template, true)
                : [],
          });
          setPreviewError(null);
        })
        .catch((error: unknown) => {
          if (!active) return;
          setPreview(null);
          setPreviewError({
            agentId: current.id,
            message: errorMessage(error),
          });
        });
    }, 300);
    return () => {
      active = false;
      clearTimeout(handle);
    };
  }, [
    current.id,
    current.name,
    current.variables,
    current.systemPrompt,
    current.systemPromptExtra,
    current.reminder,
    current.defaultModel,
    current.template,
    tools,
    connectors,
    prefs.language,
    prefs.connect,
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
          <Field orientation="horizontal">
            <FieldLabel htmlFor="aui-agent-id">{t("agent.id")}</FieldLabel>
            <Input
              id="aui-agent-id"
              value={idDraft}
              onChange={(e) => setIdDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void commitId();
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
        <FieldGroup className="gap-3">
          {TOOL_DEFINITIONS.map((tool) => (
            <Field
              key={tool.id}
              orientation="horizontal"
              className="justify-between"
            >
              <FieldLabel htmlFor={`aui-agent-tool-${tool.id}`}>
                {t(tool.labelKey)}
              </FieldLabel>
              <Switch
                id={`aui-agent-tool-${tool.id}`}
                checked={tools[tool.id as ToolId]}
                onCheckedChange={(value) =>
                  updateAgent(current.id, {
                    tools: { ...tools, [tool.id]: value },
                  })
                }
                data-slot={`aui_agent-tool-${tool.id}`}
              />
            </Field>
          ))}
        </FieldGroup>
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
        </FieldGroup>
      </FieldSet>

      <PreferencesSection
        title={t("preferences.section.variables")}
        action={
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="xs"
              onClick={() =>
                updateAgent(current.id, {
                  variables: DEFAULT_VARIABLES_SCRIPT,
                })
              }
              data-slot="aui_agent-variables-reset"
            >
              {t("agent.reset")}
            </Button>
            <Button
              variant="ghost"
              size="xs"
              disabled={externalStarting}
              onClick={() => void toggleVariablesExternal()}
              data-slot="aui_agent-variables-external"
            >
              {t(externalEditing ? "agent.doneEditing" : "agent.openInEditor")}
            </Button>
          </div>
        }
      >
        <FieldGroup className="gap-3">
          <Field orientation="horizontal">
            <FieldLabel htmlFor="aui-agent-pattern">
              {t("agent.pattern")}
            </FieldLabel>
            <InputGroup className="w-full max-w-sm">
              <CodeInput
                id="aui-agent-pattern"
                value={template.pattern}
                onChange={(value) =>
                  updateAgent(current.id, {
                    template: { ...template, pattern: value },
                  })
                }
                historyKey={`agent:${current.id}:pattern`}
                language="regex"
                className={cn(monoField, "text-xs")}
                data-slot="aui_agent-pattern"
              />
              <InputGroupAddon align="inline-end">
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <InputGroupButton
                        size="sm"
                        className={monoField}
                        aria-label={t("agent.flags")}
                        data-slot="aui_agent-flags"
                      />
                    }
                  >
                    <span>{template.flags}</span>
                    <ChevronDown className="text-muted-foreground shrink-0" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {FLAG_OPTIONS.map((flag) => (
                      <DropdownMenuCheckboxItem
                        key={flag.id}
                        checked={template.flags.includes(flag.id)}
                        disabled={flag.id === "g"}
                        onCheckedChange={(checked) => {
                          const next = new Set(template.flags);
                          if (flag.id === "g") next.add("g");
                          else if (checked) next.add(flag.id);
                          else next.delete(flag.id);
                          updateAgent(current.id, {
                            template: {
                              ...template,
                              flags: FLAG_OPTIONS.filter((option) =>
                                next.has(option.id),
                              )
                                .map((option) => option.id)
                                .join(""),
                            },
                          });
                        }}
                      >
                        <span className={mono}>{flag.id}</span>
                        <span className="text-muted-foreground">
                          {t(flag.labelKey)}
                        </span>
                      </DropdownMenuCheckboxItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </InputGroupAddon>
            </InputGroup>
          </Field>
          <Field>
            <CodeInput
              id="aui-agent-variables"
              aria-label={t("agent.variables")}
              value={current.variables ?? ""}
              onChange={(value) =>
                updateAgent(current.id, {
                  variables: value || undefined,
                })
              }
              historyKey={`agent:${current.id}:variables`}
              language="typescript"
              multiline
              spellCheck={false}
              readOnly={externalEditing}
              className={cn(
                monoField,
                "field-sizing-fixed min-h-32 resize-y text-xs",
              )}
              data-slot="aui_agent-variables"
            />
          </Field>
          {externalError && (
            <p className="text-destructive text-sm">{externalError}</p>
          )}
          {templateIssue && (
            <p className="text-destructive text-sm">{templateIssue}</p>
          )}
          {previewError?.agentId === current.id && (
            <p className="text-destructive text-sm">{previewError.message}</p>
          )}
          {preview?.agentId === current.id && (
            <>
              <div
                className={cn(
                  field,
                  "flex flex-col gap-1 rounded-xl px-3 py-2",
                )}
                data-slot="aui_agent-variables-table"
              >
                {Object.entries(preview.vars).map(([name, value]) => (
                  <div key={name} className="flex items-baseline gap-3 text-xs">
                    <span
                      className={cn(mono, "text-muted-foreground shrink-0")}
                    >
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
            </>
          )}
        </FieldGroup>
      </PreferencesSection>

      <PreferencesSection
        title={t("preferences.section.persona")}
        action={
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
        }
      >
        <FieldGroup className="gap-3">
          <Field>
            <Textarea
              id="aui-agent-prompt"
              aria-label={t("agent.prompt")}
              value={current.systemPrompt ?? ""}
              {...promptHistory}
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
            <Textarea
              id="aui-agent-prompt-extra"
              aria-label={t("agent.promptExtra")}
              value={current.systemPromptExtra ?? ""}
              {...promptExtraHistory}
              className={cn(
                monoField,
                "field-sizing-fixed min-h-32 resize-y text-xs",
              )}
              data-slot="aui_agent-prompt-extra"
            />
          </Field>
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
    </div>
  );
}

/** A resolved preview folds under its label so the variable table stays the
 *  open summary; the motion mirrors the registry collapsible elsewhere. */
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
