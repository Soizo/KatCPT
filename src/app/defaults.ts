/** Software-owned seeds: what a fresh install starts with. Once seeded, the
 * stored copy is the user's own and lives in user-data.ts, not here. */

import type { CatalogProvider } from "./model-catalog";
import { KAT_DEFAULT_AVATAR } from "./agent-avatar";
import { DEFAULT_PERSONA } from "./prompt-template";
import { DEFAULT_SHORTCUTS } from "./shortcuts";
import { DEFAULT_TOOLS } from "./tool-registry";
import { SIDEBAR_DEFAULT_WIDTH } from "./sidebar-width";
import type { AgentConnectors, Prefs, Provider, UserData } from "./user-data";

/** Dev builds seed Developer Tools on; release starts off but the user can
 * turn it on for the inspector and detailed error logging. The Demo provider stays
 * dev-build-only regardless (see readProviders). */
export const DEV_BUILD = import.meta.env.DEV;

export const DEFAULT_PREFS: Prefs = {
  sidebarCollapsed: false,
  sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
  theme: "system",
  language: "en",
  // Dev builds, including vitest, keep the demo; release builds do not.
  devMode: DEV_BUILD,
  autoCompact: true,
  shortcuts: { ...DEFAULT_SHORTCUTS },
  // Background helpers are separate from chat agents; the Namer names new
  // sessions until its owner turns it off.
  services: {
    namer: { auto: true },
    // Read-aloud stays off until the user connects a speech endpoint. The
    // OpenAI base is a convenient default; local servers work the same way.
    tts: {
      enabled: false,
      baseUrl: "https://api.openai.com/v1",
      model: "tts-1",
      voice: "alloy",
      // wav is the common denominator: OpenAI offers it and Groq Orpheus only
      // accepts it.
      format: "wav",
    },
  },
  // CLI connectors stay off until the user connects one; the GitHub tool is
  // offered to the model only while its connector is on.
  connect: {
    github: { enabled: false },
    mail: { accounts: [] },
    gmail: { accounts: [] },
  },
  // Keyless Exa searches out of the box; more sources join the fallback chain.
  search: { sources: [{ id: "exa", kind: "exa", enabled: true }] },
  // Stacks prefer locally installed fonts (the README's Fonts section lists
  // them); Geist is bundled via @fontsource-variable/geist. Serif's I.Ming
  // doubles as KaTeX's CJK fallback through the --font-serif override; latex
  // seeds to KaTeX_Main.
  fonts: {
    sans: '"Geist Variable", "Sarasa UI SC", "Plangothic P1", "Plangothic P2", sans-serif',
    serif: 'Georgia, "I.Ming", serif',
    mono: '"Maple Mono NF CN", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
    latex: 'KaTeX_Main, "Times New Roman", serif',
    // Bundled Twemoji Clean by default; system keeps the platform emoji font.
    emoji: "twemoji",
  },
};

/** A newly created agent seeds the safe catalogue defaults: websearch, fetch,
 * filesRead, recall, media and question on; python, git, filesWrite and
 * filesDelete off until the owner enables them. */
export const DEFAULT_AGENT_TOOLS = DEFAULT_TOOLS;

/** A connected CLI starts available to every agent; its owner can turn it
 * off per agent. The profile-level connection still has to exist. */
export const DEFAULT_AGENT_CONNECTORS: AgentConnectors = {
  github: true,
  mail: true,
  gmail: true,
};

/** Fresh installs seed only Kat with the default persona. Scholar and Coder
 * are creation templates in Agent settings, never pre-seeded agents. */
export const DEFAULT_AGENTS = [
  {
    id: "kat",
    name: "Kat",
    systemPrompt: DEFAULT_PERSONA,
    avatar: KAT_DEFAULT_AVATAR,
  },
];

export type AgentTemplate = {
  id: "default" | "scholar" | "coder";
  labelKey: string;
  name: string;
  systemPrompt?: string;
  tools: typeof DEFAULT_AGENT_TOOLS;
};

/** Distinct creation presets for new agents; tools follow the safe 10-switch
 * model with only the capabilities each role needs turned on. */
export const AGENT_TEMPLATES: readonly AgentTemplate[] = [
  {
    id: "default",
    labelKey: "agent.template.default",
    name: "",
    tools: { ...DEFAULT_AGENT_TOOLS },
  },
  {
    id: "scholar",
    labelKey: "agent.template.scholar",
    name: "Scholar",
    systemPrompt: [
      "You are Scholar, a careful research and analysis assistant.",
      "Ground claims in sources you retrieve, separate what sources actually say from your inference, and cite URLs or identifiers when available.",
      "Use Python for exact calculations or data checks instead of mental arithmetic.",
      "Prefer concise, well-structured answers and say plainly what could not be verified.",
    ].join(" "),
    tools: { ...DEFAULT_AGENT_TOOLS, python: true },
  },
  {
    id: "coder",
    labelKey: "agent.template.coder",
    name: "Coder",
    systemPrompt: [
      "You are Coder, a hands-on software engineering agent.",
      "Inspect files and repository state before changing them, make minimal targeted edits, and verify changes by running code or tests with Python and git where available.",
      "Report what changed and what you verified; never claim a check passed when you did not run it.",
    ].join(" "),
    tools: {
      ...DEFAULT_AGENT_TOOLS,
      python: true,
      git: true,
      filesWrite: true,
    },
  },
];

/** The built-in mock provider: picked only while dev mode is on, needs no
 * key, so a fresh clone keeps the markdown showcase testable. */
export const DEMO = {
  providerId: "demo",
  modelId: "showcase",
  name: "Demo",
} as const;

/** Seeded when dev mode is on; never written into the profile's providers. */
export const DEMO_PROVIDER: Provider = {
  id: DEMO.providerId,
  name: DEMO.name,
  format: "demo",
  enabled: true,
  models: [{ id: DEMO.modelId, enabled: true }],
};

export const seed = (): UserData => ({
  profiles: [
    {
      id: "default",
      name: "Default",
      prefs: { ...DEFAULT_PREFS },
      // Seed explicit safe tools: a stored block left undefined is legacy and
      // normalizes to legacy all-on, whereas fresh installs get safe defaults.
      agents: DEFAULT_AGENTS.map((a) => ({
        ...a,
        tools: { ...DEFAULT_AGENT_TOOLS },
      })),
      activeAgentId: DEFAULT_AGENTS[0].id,
      providers: [],
    },
  ],
  activeProfileId: "default",
});

/** Offline fallback for the models.dev catalog: a few known providers and
 * flagship models, hand-curated. The live fetch replaces this when online. */
export const DEFAULT_CATALOG: CatalogProvider[] = [
  {
    id: "openai",
    name: "OpenAI",
    format: "openai",
    env: ["OPENAI_API_KEY"],
    doc: "https://platform.openai.com/docs/models",
    models: [
      {
        id: "gpt-5.4",
        name: "GPT-5.4",
        reasoning: true,
        efforts: ["none", "low", "medium", "high", "xhigh"],
        toolCall: true,
        attachment: true,
        inputs: ["text", "image"],
      },
      {
        id: "gpt-5.1",
        name: "GPT-5.1",
        reasoning: true,
        efforts: ["none", "low", "medium", "high"],
        toolCall: true,
        attachment: true,
        inputs: ["text", "image"],
      },
      {
        id: "gpt-4o-mini",
        name: "GPT-4o mini",
        reasoning: false,
        toolCall: true,
        attachment: true,
        inputs: ["text", "image"],
      },
    ],
  },
  {
    id: "anthropic",
    name: "Anthropic",
    format: "anthropic",
    env: ["ANTHROPIC_API_KEY"],
    doc: "https://docs.anthropic.com/en/docs/about-claude/models",
    models: [
      {
        id: "claude-opus-5",
        name: "Claude Opus 5",
        reasoning: true,
        efforts: ["low", "medium", "high", "xhigh", "max"],
        toolCall: true,
        attachment: true,
        inputs: ["text", "image"],
      },
      {
        id: "claude-sonnet-5-5",
        name: "Claude Sonnet 5.5",
        reasoning: true,
        efforts: ["low", "medium", "high", "xhigh", "max"],
        toolCall: true,
        attachment: true,
        inputs: ["text", "image"],
      },
      {
        id: "claude-haiku-4-5",
        name: "Claude Haiku 4.5",
        reasoning: true,
        toolCall: true,
        attachment: true,
        inputs: ["text", "image"],
      },
    ],
  },
  {
    id: "google",
    name: "Google",
    format: "google",
    env: ["GEMINI_API_KEY"],
    doc: "https://ai.google.dev/gemini-api/docs/models",
    models: [
      {
        id: "gemini-3.7-flash",
        name: "Gemini 3.7 Flash",
        reasoning: true,
        efforts: ["low", "medium", "high"],
        toolCall: true,
        attachment: true,
        inputs: ["text", "image"],
      },
      {
        id: "gemini-flash-latest",
        name: "Gemini Flash Latest",
        reasoning: true,
        efforts: ["low", "medium", "high"],
        toolCall: true,
        attachment: true,
        inputs: ["text", "image"],
      },
    ],
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    format: "openai-compatible",
    baseUrl: "https://api.deepseek.com",
    env: ["DEEPSEEK_API_KEY"],
    doc: "https://api-docs.deepseek.com/",
    models: [
      {
        id: "deepseek-v4-pro",
        name: "DeepSeek V4 Pro",
        reasoning: true,
        efforts: ["low", "high", "max"],
        toolCall: true,
        attachment: false,
        inputs: ["text"],
      },
      {
        id: "deepseek-v4-flash",
        name: "DeepSeek V4 Flash",
        reasoning: true,
        efforts: ["low", "high", "max"],
        toolCall: true,
        attachment: true,
        inputs: ["text", "image"],
      },
    ],
  },
  {
    id: "groq",
    name: "Groq",
    format: "openai-compatible",
    baseUrl: "https://api.groq.com/openai/v1",
    env: ["GROQ_API_KEY"],
    doc: "https://console.groq.com/docs/models",
    models: [
      {
        id: "llama-3.3-70b-versatile",
        name: "Llama 3.3 70B",
        reasoning: false,
        toolCall: true,
        attachment: false,
        inputs: ["text"],
      },
      {
        id: "llama-3.1-8b-instant",
        name: "Llama 3.1 8B",
        reasoning: false,
        toolCall: true,
        attachment: false,
        inputs: ["text"],
      },
    ],
  },
  {
    id: "mistral",
    name: "Mistral",
    format: "openai-compatible",
    baseUrl: "https://api.mistral.ai/v1",
    env: ["MISTRAL_API_KEY"],
    doc: "https://docs.mistral.ai/getting-started/models/",
    models: [
      {
        id: "ministral-14b-latest",
        name: "Ministral 3 14B",
        reasoning: false,
        toolCall: true,
        attachment: true,
        inputs: ["text", "image"],
      },
      {
        id: "ministral-8b-latest",
        name: "Ministral 3 8B",
        reasoning: false,
        toolCall: true,
        attachment: true,
        inputs: ["text", "image"],
      },
    ],
  },
  {
    id: "xai",
    name: "xAI",
    format: "openai-compatible",
    baseUrl: "https://api.x.ai/v1",
    env: ["XAI_API_KEY"],
    doc: "https://docs.x.ai/docs/models",
    models: [
      {
        id: "grok-4.6",
        name: "Grok 4.6",
        reasoning: true,
        efforts: ["low", "medium", "high", "xhigh"],
        toolCall: true,
        attachment: true,
        inputs: ["text", "image"],
      },
      {
        id: "grok-4.3",
        name: "Grok 4.3",
        reasoning: true,
        efforts: ["none", "low", "medium", "high", "xhigh"],
        toolCall: true,
        attachment: true,
        inputs: ["text", "image"],
      },
    ],
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    format: "openai-compatible",
    baseUrl: "https://openrouter.ai/api/v1",
    env: ["OPENROUTER_API_KEY"],
    doc: "https://openrouter.ai/models",
    models: [
      {
        id: "thinkingmachines/inkling",
        name: "Inkling",
        reasoning: true,
        efforts: ["none", "minimal", "low", "medium", "high", "max"],
        toolCall: true,
        attachment: true,
        inputs: ["text", "image"],
      },
    ],
  },
];
