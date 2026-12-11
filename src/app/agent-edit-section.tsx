/** Preferences → Agent Edit: the edit form for one agent, opened from its
 * catalog row. Form rows use Field. */

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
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
  InputGroupInput,
} from "@/components/ui/input-group";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { mono } from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import { DEFAULT_AGENT_CONNECTORS, DEFAULT_AGENT_TOOLS } from "./defaults";
import { errorMessage } from "./error-message";
import { modelName, readCatalog, subscribeCatalog } from "./model-catalog";
import { buildModelGroups, ModelPicker } from "./model-selector";
import { PreferencesSection } from "./preferences-section";
import { PreviewBlock } from "./preview-block";
import {
  DEFAULT_PERSONA,
  DEFAULT_REMINDER,
  DEFAULT_VARIABLES_SCRIPT,
  localDate,
  localDateTime,
  normalizeTemplate,
  templateError,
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
}: {
  activeAgentId: string | null;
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
  } | null>(null);
  const [previewError, setPreviewError] = useState<{
    agentId: string;
    message: string;
  } | null>(null);
  const [testing, setTesting] = useState(false);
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

  const testPrompt = async () => {
    setTesting(true);
    setPreview(null);
    setPreviewError(null);
    const now = new Date();
    const connects = enabledConnectors(connectors, readPrefs().connect);
    // The preview shows the agent's default model; a real run uses whatever
    // the picker selected. Model ids may contain slashes (openrouter).
    const [modelProvider, ...modelRest] = (
      current.defaultModel?.value ?? ""
    ).split("/");
    const model = current.defaultModel
      ? modelName(modelProvider, modelRest.join("/"))
      : "";
    const reminder =
      current.reminder !== undefined
        ? current.reminder
        : current.systemPrompt
          ? DEFAULT_REMINDER
          : undefined;
    try {
      const result = await resolveAgentPrompts({
        ...(current.variables ? { script: current.variables } : {}),
        context: {
          name: current.name,
          agentId: current.id,
          today: localDate(now),
          now: now.toISOString(),
          localDateTime: localDateTime(now),
          language: readPrefs().language,
          // The preview shows the agent's configuration; session overrides
          // only apply on a real run.
          tools: modelToolNames(tools, connects.includes("github")),
          connects,
          model,
        },
        template,
        system: current.systemPrompt ?? "",
        ...(reminder !== undefined ? { reminder } : {}),
      });
      setPreview({
        agentId: current.id,
        system: result.system,
        reminder: result.reminder,
      });
    } catch (error) {
      setPreviewError({
        agentId: current.id,
        message: errorMessage(error),
      });
    } finally {
      setTesting(false);
    }
  };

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
  };

  return (
    <div className="flex flex-col gap-5" data-slot="aui_agent-edit-section">
      <FieldSet className="gap-3">
        <FieldLegend>{t("preferences.section.agent")}</FieldLegend>
        <FieldGroup className="gap-3">
          <Field orientation="horizontal">
            <FieldLabel htmlFor="aui-agent-name">{t("agent.name")}</FieldLabel>
            <Input
              id="aui-agent-name"
              value={current.name}
              onChange={(e) =>
                updateAgent(current.id, { name: e.target.value })
              }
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
          <Field orientation="horizontal">
            <FieldTitle>{t("agent.defaultModel")}</FieldTitle>
            <ModelPicker
              groups={groups}
              value={current.defaultModel?.value}
              effort={current.defaultModel?.effort ?? ""}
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
          <span className="flex items-center gap-1">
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
              onClick={() => void testPrompt()}
              disabled={testing}
              data-slot="aui_agent-test"
            >
              {testing ? t("agent.testing") : t("agent.test")}
            </Button>
          </span>
        }
      >
        <FieldGroup className="gap-3">
          <Field orientation="horizontal">
            <FieldLabel htmlFor="aui-agent-pattern">
              {t("agent.pattern")}
            </FieldLabel>
            <InputGroup className="w-full max-w-sm">
              <InputGroupInput
                id="aui-agent-pattern"
                value={template.pattern}
                onChange={(e) =>
                  updateAgent(current.id, {
                    template: { ...template, pattern: e.target.value },
                  })
                }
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
            <Textarea
              id="aui-agent-variables"
              aria-label={t("agent.variables")}
              value={current.variables ?? ""}
              onChange={(e) =>
                updateAgent(current.id, {
                  variables: e.target.value || undefined,
                })
              }
              spellCheck={false}
              className={cn(
                monoField,
                "field-sizing-fixed min-h-32 resize-y text-xs",
              )}
              data-slot="aui_agent-variables"
            />
          </Field>
          {templateIssue && (
            <p className="text-destructive text-sm">{templateIssue}</p>
          )}
          {previewError?.agentId === current.id && (
            <p className="text-destructive text-sm">{previewError.message}</p>
          )}
          {preview?.agentId === current.id && (
            <>
              <PreviewBlock label={t("agent.previewSystem")}>
                {preview.system || "—"}
              </PreviewBlock>
              <PreviewBlock label={t("agent.previewReminder")}>
                {preview.reminder || "—"}
              </PreviewBlock>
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
              onChange={(e) =>
                updateAgent(current.id, {
                  systemPrompt: e.target.value || undefined,
                })
              }
              className={cn(
                monoField,
                "field-sizing-fixed min-h-96 resize-y text-xs",
              )}
              data-slot="aui_agent-prompt"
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
